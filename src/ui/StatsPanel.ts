import { ACHIEVEMENTS } from '../shared/achievements';
import { BUILDINGS, FACTIONS, RES, TIER, UNITS } from '../shared/constants';
import { getGermanResourceName } from '../shared/deNames';
import {
  FERTILITY_ICONS,
  FERTILITY_LABELS_DE,
  getTierNameDe,
  PRODUCTION_CHAINS,
  TIER_UNLOCK_HINTS_DE,
  type FertilityKey,
} from '../shared/progression';
import {
  EXPANSION_ITEM_BY_ID,
  EXPEDITION_DEFS,
  ISLAND_SPECIALIZATIONS,
  isIslandItemId,
  isShipItemId,
  type ActiveExpeditionView,
  type ExpeditionKind,
  type ExpansionItemId,
  type IslandSpecializationId,
  type OwnedItemEntry,
} from '../shared/expansion';
import { isPlayerBuildableId } from './BuildMenu';
import { PanelRenderGuard } from './domStability';
import type {
  ArmyStance,
  BuildingInspectorInfo,
  EconomyStats,
  GameData,
  GroundUnitSummary,
  ShipSummary,
  StatsHistoryPoint,
} from '../shared/types';

export interface IslandInspectorData {
  readonly islandId: number;
  readonly title: string;
  readonly ownerKind: 'unclaimed' | 'player' | 'ai' | 'trader' | 'pirate';
  readonly ownerName?: string;
  readonly fertilities: readonly FertilityKey[];
  readonly deposits: {
    readonly trees: number;
    readonly clay: number;
    readonly iron: number;
    readonly stone: number;
    readonly fish: number;
  };
  readonly tileCount: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly isPreview?: boolean;
  readonly specialization?: IslandSpecializationId;
  readonly equippedIslandItem?: ExpansionItemId | null;
}

export interface StatsPanelCallbacks {
  onFocusLocation: (x: number, y: number) => void;
  onCloseInspector: () => void;
  onRepairBuilding?: (buildingInstanceId: number) => void;
  onUpgradeBuilding?: (buildingInstanceId: number) => void;
  onUpgradeAllHouses?: () => void;
  onCopyBuilding?: (buildingId: number) => void;
  onRecruitSoldier?: (barracksId: number, unitTypeId?: number) => void;
  onTogglePauseBuilding?: (buildingInstanceId: number) => void;
  onSetTaxRate?: (taxRate: number) => void;
  onSetUpgradeLock?: (locked: boolean) => void;
  onCommandShip?: (shipId: number) => void;
  onSetShipEscort?: (shipId: number, targetShipId: number | null) => void;
  onStartShipPatrol?: (shipId: number, cancel?: boolean) => void;
  onEmbarkSoldiers?: (shipId: number) => void;
  onDisembarkSoldiers?: (shipId: number) => void;
  onRepairShip?: (shipId: number) => void;
  onTransferShipCargo?: (shipId: number, warehouseId: number, resourceId: number, amount: number) => void;
  onTradeShipWithPartner?: (
    shipId: number,
    partnerKind: 'trader' | 'ai',
    partnerId: number,
    resourceId: number,
    amount: number,
  ) => void;
  onCommandArmy?: () => void;
  onSetArmyStance?: (stance: ArmyStance) => void;
  onRenameIsland?: (islandId: number, name: string) => void;
  onRenameWarehouse?: (warehouseId: number, name: string) => void;
  onSetIslandSpecialization?: (islandId: number, spec: IslandSpecializationId) => void;
  onEquipIslandItem?: (islandId: number, itemId: ExpansionItemId | null) => void;
  onStartExpedition?: (shipId: number, kind: ExpeditionKind) => void;
  onResolveExpeditionChoice?: (expeditionId: number, choiceIndex: 0 | 1) => void;
  onEquipShipItem?: (shipId: number, itemId: ExpansionItemId | null) => void;
}

const DIFFICULTY_LABELS: Record<string, string> = {
  relaxed: 'Entspannt',
  normal: 'Normal',
  hard: 'Anspruchsvoll',
};

const TAX_STEPS: ReadonlyArray<{ rate: number; label: string; happyHint: string }> = [
  { rate: 0.5, label: '50%', happyHint: '+2 %/s Zufriedenheit (sehr niedrig)' },
  { rate: 0.75, label: '75%', happyHint: '+1 %/s Zufriedenheit (mild)' },
  { rate: 1.0, label: '100%', happyHint: '±0 %/s Zufriedenheit (Standard)' },
  { rate: 1.25, label: '125%', happyHint: '-1 %/s Zufriedenheit (hoch)' },
  { rate: 1.5, label: '150%', happyHint: '-2 %/s Zufriedenheit (sehr hoch)' },
];

type StatsTabId = 'overview' | 'flows' | 'chains' | 'charts' | 'achievements';

const REASON_TEXT: Record<string, string> = {
  NO_ROAD: 'Keine Straße',
  MISSING_INPUT: 'Fehlt Rohstoff',
  STORAGE_FULL: 'Lager voll',
};

function fmtRate(v: number): string {
  return v.toFixed(1).replace('.', ',');
}

function fmtSec(v: number): string {
  if (v <= 0) return '0 s';
  if (v < 10) return `${v.toFixed(1).replace('.', ',')} s`;
  return `${Math.round(v)} s`;
}

export class StatsPanel {
  private readonly panelEl = document.getElementById('stats-panel');
  private readonly tabsEl = document.getElementById('stats-tabs');
  private readonly overviewEl = document.getElementById('stats-view-overview');
  private readonly flowsEl = document.getElementById('stats-view-flows');
  private readonly chainsEl = document.getElementById('stats-view-chains');
  private readonly chartsViewEl = document.getElementById('stats-view-charts');
  private readonly achievementsViewEl = document.getElementById('stats-view-achievements');
  private readonly balanceEl = document.getElementById('stats-balance');
  private readonly logisticsEl = document.getElementById('stats-logistics');
  private readonly populationEl = document.getElementById('stats-population');
  private readonly tiersEl = document.getElementById('stats-tiers');
  private readonly bottlenecksEl = document.getElementById('stats-bottlenecks');
  private readonly chartsEl = document.getElementById('stats-charts');
  private readonly achievementsEl = document.getElementById('stats-achievements');
  private readonly toggleBtn = document.getElementById('btn-stats') as HTMLButtonElement | null;
  private readonly inspectorEl = document.getElementById('inspector-box');
  private readonly statsGuard = new PanelRenderGuard(this.panelEl);
  private readonly inspectorGuard = new PanelRenderGuard(this.inspectorEl);

  private visible = false;
  private activeTab: StatsTabId = 'overview';
  private callbacks: StatsPanelCallbacks | null = null;
  private lastStats: EconomyStats | null = null;
  private lastTiers: Record<number, number> = {};
  private lastGameData: GameData | null = null;
  private unlockedAchievements = new Set<string>();
  private lastInspectorSig = '';
  private lastStatsSig = '';
  private activeExpeditions: ActiveExpeditionView[] = [];
  private ownedItems: OwnedItemEntry[] = [];

  setExpansionState(
    expeditions: readonly ActiveExpeditionView[],
    ownedItems: readonly OwnedItemEntry[],
  ): void {
    this.activeExpeditions = [...expeditions];
    this.ownedItems = [...ownedItems];
  }

  bind(callbacks: StatsPanelCallbacks, gameData: GameData): void {
    this.callbacks = callbacks;
    this.lastGameData = gameData;
    if (this.toggleBtn) {
      this.toggleBtn.onclick = () => this.setVisible(!this.visible);
    }
    if (this.tabsEl) {
      const buttons = this.tabsEl.querySelectorAll<HTMLButtonElement>('button[data-stats-tab]');
      for (const btn of buttons) {
        btn.onclick = () => {
          const next = btn.dataset['statsTab'];
          if (
            next === 'overview' ||
            next === 'flows' ||
            next === 'chains' ||
            next === 'charts' ||
            next === 'achievements'
          ) {
            this.activeTab = next;
            this.lastStatsSig = '';
            this.syncTabButtons();
            this.render();
          }
        };
      }
      this.syncTabButtons();
    }
  }

  setVisible(next: boolean): void {
    this.visible = next;
    if (this.panelEl) this.panelEl.style.display = next ? 'flex' : 'none';
    this.toggleBtn?.classList.toggle('active', next);
    if (next) {
      this.lastStatsSig = '';
      this.render();
    } else {
      this.statsGuard.clearPending();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  setUnlockedAchievements(ids: ReadonlySet<string>): void {
    this.unlockedAchievements = new Set(ids);
    const achBtn = this.tabsEl?.querySelector<HTMLButtonElement>('button[data-stats-tab="achievements"]');
    if (achBtn) {
      achBtn.textContent = `🏆 Erfolge (${this.unlockedAchievements.size}/${ACHIEVEMENTS.length})`;
    }
    if (this.visible) {
      this.statsGuard.runOrDefer(() => {
        if (this.visible) this.render();
      });
    }
  }

  update(stats: EconomyStats, tierCounts: Record<number, number>): void {
    this.lastStats = stats;
    this.lastTiers = tierCounts;
    if (this.toggleBtn) {
      const warnCount = stats.bottlenecks.length;
      const foodDeficit =
        stats.population &&
        stats.population.foodDemandPerMin > 0 &&
        stats.population.foodProductionPerMin < stats.population.foodDemandPerMin;
      const logCongested = stats.logistics?.status === 'congested';
      const nextLabel =
        warnCount > 0
          ? `📊 Wirtschaft (${warnCount} ⚠)`
          : foodDeficit
            ? '📊 Wirtschaft (🍽 ⚠)'
            : logCongested
              ? '📊 Wirtschaft (🚚 ⚠)'
              : '📊 Wirtschaft';
      if (this.toggleBtn.textContent !== nextLabel) {
        this.toggleBtn.textContent = nextLabel;
      }
    }
    if (this.visible) {
      this.statsGuard.runOrDefer(() => {
        if (this.visible) this.render();
      });
    }
  }

  private createInspectorHeader(
    icon: string,
    titleText: string,
    subtitleText: string,
    focusPos?: { x: number; y: number },
  ): HTMLDivElement {
    const head = document.createElement('div');
    head.className = 'insp-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'insp-title-wrap';
    const title = document.createElement('div');
    title.className = 'insp-title';
    title.textContent = `${icon} ${titleText}`;
    const sub = document.createElement('div');
    sub.className = 'insp-subtitle';
    sub.textContent = subtitleText;
    titleWrap.append(title, sub);

    const btns = document.createElement('div');
    btns.className = 'insp-head-btns';
    if (focusPos) {
      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'insp-icon-btn';
      focusBtn.title = 'Kamera zentrieren';
      focusBtn.textContent = '⌖';
      focusBtn.onclick = () => this.callbacks?.onFocusLocation(focusPos.x, focusPos.y);
      btns.appendChild(focusBtn);
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'insp-icon-btn';
    closeBtn.title = 'Schließen';
    closeBtn.textContent = '✕';
    closeBtn.onclick = () => this.callbacks?.onCloseInspector();
    btns.appendChild(closeBtn);

    head.append(titleWrap, btns);
    return head;
  }

  private createRenameRow(
    currentName: string,
    placeholder: string,
    onSave: (nextName: string) => void,
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'insp-rename-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'insp-rename-input';
    input.maxLength = 36;
    input.placeholder = placeholder;
    input.value = currentName;

    const commit = (): void => {
      const next = input.value.trim().replace(/\s+/g, ' ');
      if (next.length > 0 && next !== currentName) {
        onSave(next);
      }
      input.blur();
    };

    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = currentName;
        input.blur();
      }
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'insp-icon-btn';
    saveBtn.title = 'Namen speichern (Enter)';
    saveBtn.textContent = '✓';
    saveBtn.onclick = () => commit();

    row.append(input, saveBtn);
    return row;
  }

  private createKpiTile(label: string, value: string, sub?: string, valClass = ''): HTMLDivElement {
    const tile = document.createElement('div');
    tile.className = 'insp-kpi';
    const l = document.createElement('span');
    l.className = 'insp-kpi-label';
    l.textContent = label;
    const v = document.createElement('strong');
    v.className = `insp-kpi-val${valClass ? ` ${valClass}` : ''}`;
    v.textContent = value;
    tile.append(l, v);
    if (sub) {
      const s = document.createElement('span');
      s.className = 'insp-kpi-sub';
      s.textContent = sub;
      tile.appendChild(s);
    }
    return tile;
  }

  showShipInspector(
    ship: ShipSummary,
    playerSoldiersOnLand: number,
    nearWarehouseResources?: Record<number, number>,
    friendlyShips?: readonly ShipSummary[],
  ): void {
    if (!this.inspectorEl) return;
    const whResSig = nearWarehouseResources
      ? `${nearWarehouseResources[RES.BOARDS] ?? 0},${nearWarehouseResources[RES.TOOLS] ?? 0},${nearWarehouseResources[RES.BRICKS] ?? 0},${nearWarehouseResources[RES.FOOD] ?? 0}`
      : '';
    const tpSig = ship.nearTradePartner
      ? `${ship.nearTradePartner.kind}:${ship.nearTradePartner.partnerId}:${ship.nearTradePartner.stance}:${JSON.stringify(ship.nearTradePartner.stock)}`
      : '';
    const escortTarget =
      ship.escortShipId && friendlyShips
        ? friendlyShips.find((s) => s.id === ship.escortShipId)?.name ?? ''
        : '';
    const otherCount = friendlyShips ? friendlyShips.filter((s) => s.id !== ship.id).length : 0;
    const activeExp = this.activeExpeditions.find((e) => e.shipId === ship.id);
    const expSig = activeExp
      ? `${activeExp.id}:${Math.round(activeExp.progress * 40)}:${activeExp.dilemma ? 1 : 0}:${activeExp.remainingSec}`
      : 'none';
    const itemsSig = this.ownedItems
      .filter((it) => isShipItemId(it.itemId))
      .map((it) => `${it.itemId}=${it.count}`)
      .join(',');
    const sig = `ship:${ship.id}:${ship.name}:${ship.hp}/${ship.maxHp}:${Math.round(ship.x)},${Math.round(ship.y)}:${ship.state}:${ship.capacity}:${ship.equippedItemId ?? ''}:${expSig}:${itemsSig}:${ship.nearWarehouseId ?? 0}:${whResSig}:${tpSig}:${ship.escortShipId ?? 0}:${escortTarget}:${ship.patrolActive ? 1 : 0}:${otherCount}:${ship.repairing ? Math.round((ship.repairProgress ?? 0) * 50) : 0}:${ship.embarkedCount ?? 0}/${ship.troopCapacity ?? 0}:${ship.tradeRoute?.enabled ? 1 : 0}:${playerSoldiersOnLand}:${JSON.stringify(ship.cargo)}`;
    if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') return;
    this.inspectorGuard.runOrDefer(() => {
      if (!this.inspectorEl) return;
      if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') return;
      this.lastInspectorSig = sig;
      this.renderShipInspectorNow(ship, playerSoldiersOnLand, nearWarehouseResources, friendlyShips);
    });
  }

  private renderShipInspectorNow(
    ship: ShipSummary,
    playerSoldiersOnLand: number,
    nearWarehouseResources?: Record<number, number>,
    friendlyShips?: readonly ShipSummary[],
  ): void {
    if (!this.inspectorEl) return;
    this.inspectorEl.style.display = 'flex';
    this.inspectorEl.dataset['category'] = 'unit';
    this.inspectorEl.replaceChildren();

    const isLineShip = ship.unitTypeId === UNITS.SHIP_OF_THE_LINE;
    const isFrigate = ship.unitTypeId === UNITS.FRIGATE || isLineShip;
    const kindLabel = isLineShip
      ? 'Flaggschiff (Linienschiff · 380 TP)'
      : isFrigate
        ? 'Kriegsschiff (Fregatte)'
        : 'Handelsschiff (Huker)';
    this.inspectorEl.appendChild(
      this.createInspectorHeader(
        isLineShip ? '👑' : isFrigate ? '⚓' : '⛵',
        ship.name,
        `${kindLabel} · Pos (${Math.round(ship.x)}, ${Math.round(ship.y)})`,
        { x: ship.x, y: ship.y },
      ),
    );

    const hpRatio = ship.maxHp > 0 ? Math.max(0, Math.min(1, ship.hp / ship.maxHp)) : 1;
    const hpRow = document.createElement('div');
    hpRow.className = 'econ-kv';
    hpRow.innerHTML = `<span>Zustand (TP)</span><strong>${ship.hp} / ${ship.maxHp}</strong>`;
    const hpTrack = document.createElement('div');
    hpTrack.className = 'mini-progress-track';
    const hpFill = document.createElement('div');
    hpFill.className = 'mini-progress-fill';
    hpFill.style.width = `${Math.round(hpRatio * 100)}%`;
    hpTrack.appendChild(hpFill);
    this.inspectorEl.append(hpRow, hpTrack);

    const statePill = document.createElement('div');
    statePill.className = `insp-status-banner ${ship.repairing ? 'warn' : ship.state === 'SAILING' ? 'ok' : 'neutral'}`;
    statePill.textContent = ship.repairing
      ? `🔧 In Werftreparatur (${Math.round((ship.repairProgress ?? 0) * 100)}%)`
      : ship.state === 'SAILING'
        ? '⛵ Auf See — segelt zum Ziel'
        : ship.state === 'TRADING'
          ? '📦 Verlädt Waren am Kontor'
          : ship.tradeRoute?.enabled
            ? '🔄 Automatische Handelsroute aktiv'
            : ship.nearWarehouseName
              ? `⚓ Am Kontor „${ship.nearWarehouseName}“ — bereit zum Beladen`
              : '⚓ Vor Anker — bereit für Befehle';
    this.inspectorEl.appendChild(statePill);

    const embarked = ship.embarkedCount ?? 0;
    const cap = ship.troopCapacity ?? 0;
    const totalCargo = Object.values(ship.cargo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
    const cargoEntries = Object.entries(ship.cargo)
      .filter(([, amt]) => amt > 0)
      .map(([k, amt]) => `${amt} ${getGermanResourceName(Number(k), this.lastGameData ?? undefined)}`);
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'insp-kpi-grid';
    kpiGrid.append(
      this.createKpiTile('⚔ Truppen an Bord', `${embarked} / ${cap}`, cap > 0 ? 'Landungsfähig' : 'Kein Transport'),
      this.createKpiTile(
        '📦 Laderaum',
        `${totalCargo} / ${ship.capacity}`,
        cargoEntries.slice(0, 2).join(', ') || 'Leer',
      ),
    );
    this.inspectorEl.appendChild(kpiGrid);

    if (ship.nearWarehouseId) {
      const whId = ship.nearWarehouseId;
      const freeSpace = Math.max(0, ship.capacity - totalCargo);
      const cargoHead = document.createElement('div');
      cargoHead.className = 'insp-section-label';
      cargoHead.textContent = `📦 Schnell-Verladung (${ship.nearWarehouseName ?? 'Kontor'})`;
      this.inspectorEl.appendChild(cargoHead);

      const quickRow = document.createElement('div');
      quickRow.className = 'insp-actions';
      const quickRes: ReadonlyArray<{ id: number; label: string }> = [
        { id: RES.BOARDS, label: 'Bretter' },
        { id: RES.TOOLS, label: 'Werkzeug' },
        { id: RES.BRICKS, label: 'Ziegel' },
        { id: RES.FOOD, label: 'Nahrung' },
      ];
      for (const r of quickRes) {
        const inWh = nearWarehouseResources?.[r.id] ?? 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'insp-btn success';
        btn.style.minWidth = '72px';
        btn.disabled = freeSpace <= 0 || inWh <= 0;
        btn.textContent = `⬆ +5 ${r.label}`;
        btn.title = `${r.label} laden (im Kontor: ${inWh})`;
        btn.onclick = () => this.callbacks?.onTransferShipCargo?.(ship.id, whId, r.id, 5);
        quickRow.appendChild(btn);
      }
      this.inspectorEl.appendChild(quickRow);

      if (totalCargo > 0) {
        const unloadRow = document.createElement('div');
        unloadRow.className = 'insp-actions';
        const unloadAllBtn = document.createElement('button');
        unloadAllBtn.type = 'button';
        unloadAllBtn.className = 'insp-btn primary';
        unloadAllBtn.textContent = `⬇ Gesamte Ladung (${totalCargo}) im Kontor abladen`;
        unloadAllBtn.onclick = () => this.callbacks?.onTransferShipCargo?.(ship.id, whId, 0, -999);
        unloadRow.appendChild(unloadAllBtn);
        this.inspectorEl.appendChild(unloadRow);
      }
    }

    if (ship.nearTradePartner) {
      const tp = ship.nearTradePartner;
      const freeSpace = Math.max(0, ship.capacity - totalCargo);
      const tradeHead = document.createElement('div');
      tradeHead.className = 'insp-section-label';
      tradeHead.textContent = `⚖ Direkthandel · ${tp.name}`;
      this.inspectorEl.appendChild(tradeHead);

      const quickBuyRow = document.createElement('div');
      quickBuyRow.className = 'insp-actions';
      const featured: ReadonlyArray<{ id: number; label: string }> = [
        { id: RES.TOOLS, label: 'Werkzeug' },
        { id: RES.BOARDS, label: 'Bretter' },
        { id: RES.BRICKS, label: 'Ziegel' },
        { id: RES.FOOD, label: 'Nahrung' },
      ];
      for (const r of featured) {
        const avail = tp.stock[r.id] ?? 0;
        const price = tp.buyPrices[r.id] ?? 12;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'insp-btn success';
        btn.style.minWidth = '72px';
        btn.disabled = freeSpace <= 0 || avail <= 0;
        btn.textContent = `🛒 +5 ${r.label}`;
        btn.title = `${r.label} kaufen (${price} G/Stk · Vorrat: ${avail})`;
        btn.onclick = () => this.callbacks?.onTradeShipWithPartner?.(ship.id, tp.kind, tp.partnerId, r.id, 5);
        quickBuyRow.appendChild(btn);
      }
      this.inspectorEl.appendChild(quickBuyRow);

      if (totalCargo > 0) {
        const sellRow = document.createElement('div');
        sellRow.className = 'insp-actions';
        const sellAllBtn = document.createElement('button');
        sellAllBtn.type = 'button';
        sellAllBtn.className = 'insp-btn primary';
        sellAllBtn.textContent = `💰 Gesamte Ladung (${totalCargo}) verkaufen`;
        sellAllBtn.onclick = () => this.callbacks?.onTradeShipWithPartner?.(ship.id, tp.kind, tp.partnerId, 0, -999);
        sellRow.appendChild(sellAllBtn);
        this.inspectorEl.appendChild(sellRow);
      }
    }

    const actions = document.createElement('div');
    actions.className = 'insp-actions';
    const cmdBtn = document.createElement('button');
    cmdBtn.type = 'button';
    cmdBtn.className = 'insp-btn primary';
    cmdBtn.textContent = '⚓ Ziel wählen';
    cmdBtn.onclick = () => this.callbacks?.onCommandShip?.(ship.id);
    actions.appendChild(cmdBtn);

    if (isFrigate) {
      const otherFriendly = (friendlyShips ?? []).filter((s) => s.id !== ship.id);
      const escorted = ship.escortShipId
        ? otherFriendly.find((s) => s.id === ship.escortShipId)
        : undefined;
      if (escorted) {
        const stopEscortBtn = document.createElement('button');
        stopEscortBtn.type = 'button';
        stopEscortBtn.className = 'insp-btn success';
        stopEscortBtn.textContent = `🛡 Eskorte (${escorted.name}) beenden`;
        stopEscortBtn.onclick = () => this.callbacks?.onSetShipEscort?.(ship.id, null);
        actions.appendChild(stopEscortBtn);
      } else if (otherFriendly.length > 0) {
        const preferred =
          otherFriendly.find((s) => s.unitTypeId !== UNITS.FRIGATE) ?? otherFriendly[0]!;
        const escortBtn = document.createElement('button');
        escortBtn.type = 'button';
        escortBtn.className = 'insp-btn';
        escortBtn.textContent = `🛡 Eskortiere ${preferred.name}`;
        escortBtn.title = 'Fregatte begleitet und schützt dieses Schiff automatisch';
        escortBtn.onclick = () => this.callbacks?.onSetShipEscort?.(ship.id, preferred.id);
        actions.appendChild(escortBtn);
      }

      const patrolBtn = document.createElement('button');
      patrolBtn.type = 'button';
      patrolBtn.className = ship.patrolActive ? 'insp-btn success' : 'insp-btn';
      patrolBtn.textContent = ship.patrolActive ? '⏹ Patrouille stoppen' : '🔁 Patrouille setzen';
      patrolBtn.title = ship.patrolActive
        ? 'Laufende Seepatrouille beenden'
        : 'Danach auf eine Wasserstelle klicken, um zwischen hier und dort zu patrouillieren';
      patrolBtn.onclick = () => this.callbacks?.onStartShipPatrol?.(ship.id, Boolean(ship.patrolActive));
      actions.appendChild(patrolBtn);
    }

    if (cap > 0) {
      const embBtn = document.createElement('button');
      embBtn.type = 'button';
      embBtn.className = 'insp-btn';
      embBtn.textContent = '⬆ Einschiffen';
      embBtn.disabled = embarked >= cap || playerSoldiersOnLand <= 0;
      embBtn.onclick = () => this.callbacks?.onEmbarkSoldiers?.(ship.id);
      actions.appendChild(embBtn);
    }
    if (embarked > 0) {
      const disBtn = document.createElement('button');
      disBtn.type = 'button';
      disBtn.className = 'insp-btn primary';
      disBtn.textContent = '⬇ Anlanden';
      disBtn.onclick = () => this.callbacks?.onDisembarkSoldiers?.(ship.id);
      actions.appendChild(disBtn);
    }
    if (!ship.repairing && !ship.onExpedition && ship.hp < ship.maxHp) {
      const repBtn = document.createElement('button');
      repBtn.type = 'button';
      repBtn.className = 'insp-btn';
      repBtn.textContent = '🔧 Reparieren';
      repBtn.onclick = () => this.callbacks?.onRepairShip?.(ship.id);
      actions.appendChild(repBtn);
    }
    this.inspectorEl.appendChild(actions);

    // Overseas Expeditions section
    const activeExp = this.activeExpeditions.find((e) => e.shipId === ship.id);
    const expHead = document.createElement('div');
    expHead.className = 'insp-section-label';
    expHead.textContent = '🧭 Übersee-Expedition';
    this.inspectorEl.appendChild(expHead);

    if (activeExp) {
      const expDef = EXPEDITION_DEFS[activeExp.kind];
      const expCard = document.createElement('div');
      expCard.className = 'quest-card';
      const pct = Math.round(activeExp.progress * 100);
      const header = document.createElement('div');
      header.className = 'econ-kv';
      header.innerHTML = `<span>${expDef.icon} ${expDef.nameDe}</span><strong>${pct}% · noch ${activeExp.remainingSec} s</strong>`;
      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      expCard.append(header, track);

      if (activeExp.dilemma) {
        const dilTitle = document.createElement('div');
        dilTitle.className = 'insp-status-banner warn';
        dilTitle.textContent = `⚠ ${activeExp.dilemma.titleDe}: ${activeExp.dilemma.promptDe}`;
        const dilActions = document.createElement('div');
        dilActions.className = 'insp-actions';
        const btn0 = document.createElement('button');
        btn0.type = 'button';
        btn0.className = 'insp-btn success';
        btn0.textContent = activeExp.dilemma.choice0Label;
        btn0.onclick = () => this.callbacks?.onResolveExpeditionChoice?.(activeExp.id, 0);
        const btn1 = document.createElement('button');
        btn1.type = 'button';
        btn1.className = 'insp-btn primary';
        btn1.textContent = activeExp.dilemma.choice1Label;
        btn1.onclick = () => this.callbacks?.onResolveExpeditionChoice?.(activeExp.id, 1);
        dilActions.append(btn0, btn1);
        expCard.append(dilTitle, dilActions);
      } else {
        const note = document.createElement('div');
        note.className = 'diplo-meta';
        note.textContent = 'Schiff kehrt nach Abschluss automatisch mit Gold & seltenen Items zurück.';
        expCard.appendChild(note);
      }
      this.inspectorEl.appendChild(expCard);
    } else if (this.callbacks?.onStartExpedition) {
      const expRow = document.createElement('div');
      expRow.className = 'insp-actions';
      for (const kind of ['treasure', 'spice_route', 'privateer'] as const) {
        const def = EXPEDITION_DEFS[kind];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'insp-btn';
        btn.textContent = `${def.icon} ${def.nameDe} (${def.costGold} G)`;
        btn.title = `${def.shortDescDe} · Dauer: ~${def.durationSec} s`;
        btn.onclick = () => this.callbacks?.onStartExpedition?.(ship.id, kind);
        expRow.appendChild(btn);
      }
      this.inspectorEl.appendChild(expRow);
    }

    // Captain / Ship Equipment Item section
    const ownedShipItems = this.ownedItems.filter((it) => isShipItemId(it.itemId));
    if (ship.equippedItemId || ownedShipItems.length > 0) {
      const itemHead = document.createElement('div');
      itemHead.className = 'insp-section-label';
      itemHead.textContent = '✨ Schiffs-Ausrüstung';
      this.inspectorEl.appendChild(itemHead);

      if (ship.equippedItemId) {
        const curDef = EXPANSION_ITEM_BY_ID[ship.equippedItemId];
        const curRow = document.createElement('div');
        curRow.className = 'insp-status-banner ok';
        curRow.style.display = 'flex';
        curRow.style.justifyContent = 'space-between';
        curRow.style.alignItems = 'center';
        curRow.style.gap = '6px';
        const txt = document.createElement('span');
        txt.textContent = `${curDef.icon} ${curDef.nameDe} (${curDef.shortBonusDe})`;
        const unequipBtn = document.createElement('button');
        unequipBtn.type = 'button';
        unequipBtn.className = 'insp-btn';
        unequipBtn.style.padding = '2px 7px';
        unequipBtn.style.flex = '0 0 auto';
        unequipBtn.disabled = Boolean(ship.onExpedition);
        unequipBtn.textContent = 'Ablegen';
        unequipBtn.onclick = () => this.callbacks?.onEquipShipItem?.(ship.id, null);
        curRow.append(txt, unequipBtn);
        this.inspectorEl.appendChild(curRow);
      }

      if (ownedShipItems.length > 0 && !ship.onExpedition) {
        const eqRow = document.createElement('div');
        eqRow.className = 'insp-actions';
        for (const entry of ownedShipItems) {
          const def = EXPANSION_ITEM_BY_ID[entry.itemId];
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'insp-btn success';
          btn.textContent = `${def.icon} ${def.nameDe} ×${entry.count}`;
          btn.title = `${def.descriptionDe}`;
          btn.onclick = () => this.callbacks?.onEquipShipItem?.(ship.id, entry.itemId);
          eqRow.appendChild(btn);
        }
        this.inspectorEl.appendChild(eqRow);
      }
    }
  }

  showSoldierInspector(
    soldier: GroundUnitSummary | null,
    totalLandSoldiers: number,
    armyStance: ArmyStance,
  ): void {
    if (!this.inspectorEl) return;
    if (!soldier && totalLandSoldiers <= 0) {
      this.lastInspectorSig = '';
      this.inspectorGuard.clearPending();
      this.inspectorEl.style.display = 'none';
      return;
    }
    const sig = `soldier:${soldier?.id ?? 'army'}:${soldier ? `${soldier.unitTypeId}:${soldier.hp}/${soldier.maxHp}:${Math.round(soldier.x)},${Math.round(soldier.y)}:${soldier.state}` : 'none'}:${totalLandSoldiers}:${armyStance}`;
    if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') return;
    this.inspectorGuard.runOrDefer(() => {
      if (!this.inspectorEl) return;
      if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') return;
      this.lastInspectorSig = sig;
      this.renderSoldierInspectorNow(soldier, totalLandSoldiers, armyStance);
    });
  }

  private renderSoldierInspectorNow(
    soldier: GroundUnitSummary | null,
    totalLandSoldiers: number,
    armyStance: ArmyStance,
  ): void {
    if (!this.inspectorEl) return;
    this.inspectorEl.style.display = 'flex';
    this.inspectorEl.dataset['category'] = 'combat';
    this.inspectorEl.replaceChildren();

    const isSiege = soldier?.unitTypeId === UNITS.SIEGE_CANNON;
    const isMusketeer = soldier?.unitTypeId === UNITS.MUSKETEER;
    const title = soldier ? soldier.name : `Insel-Armee (${totalLandSoldiers} Soldaten)`;
    const sub = soldier
      ? `${isSiege ? 'Belagerungskanone · 7,5 Felder · 38 Gebäudeschaden' : isMusketeer ? 'Musketier · Fernkampf (6,5 Felder)' : 'Schwertkämpfer · Nahkampf'} · Pos (${Math.round(soldier.x)}, ${Math.round(soldier.y)}) · Sold: 10 G/Min`
      : `Gruppenbefehl aktiv · Sold gesamt: ${totalLandSoldiers * 10} G/Min`;
    this.inspectorEl.appendChild(
      this.createInspectorHeader(
        isSiege ? '💣' : isMusketeer ? '🔫' : '⚔',
        title,
        sub,
        soldier ? { x: soldier.x, y: soldier.y } : undefined,
      ),
    );

    if (soldier) {
      const hpRatio = soldier.maxHp > 0 ? Math.max(0, Math.min(1, soldier.hp / soldier.maxHp)) : 1;
      const hpRow = document.createElement('div');
      hpRow.className = 'econ-kv';
      hpRow.innerHTML = `<span>Trefferpunkte</span><strong>${soldier.hp} / ${soldier.maxHp}</strong>`;
      const hpTrack = document.createElement('div');
      hpTrack.className = 'mini-progress-track';
      const hpFill = document.createElement('div');
      hpFill.className = 'mini-progress-fill';
      hpFill.style.width = `${Math.round(hpRatio * 100)}%`;
      hpTrack.appendChild(hpFill);
      this.inspectorEl.append(hpRow, hpTrack);

      const statusBanner = document.createElement('div');
      statusBanner.className = `insp-status-banner ${soldier.state === 'FIGHTING' ? 'danger' : soldier.state === 'MARCHING' ? 'ok' : 'neutral'}`;
      statusBanner.textContent =
        soldier.state === 'FIGHTING'
          ? isSiege
            ? '💣 Beschießt Befestigungen!'
            : isMusketeer
              ? '🔫 Im Feuergefecht!'
              : '⚔ Im Nahkampf!'
          : soldier.state === 'MARCHING'
            ? '🥾 Marschiert zum Ziel'
            : '🛡 Bereit (Rechtsklick / Tippen für Ziel)';
      this.inspectorEl.appendChild(statusBanner);
    }

    const stanceLabel = document.createElement('div');
    stanceLabel.className = 'diplo-meta';
    stanceLabel.textContent = 'Armee-Haltung (alle Soldaten):';
    const stanceRow = document.createElement('div');
    stanceRow.className = 'army-stance-row';
    const stances: ReadonlyArray<{ id: ArmyStance; label: string }> = [
      { id: 'defend', label: '🛡 Vert.' },
      { id: 'attack', label: '⚔ Offens.' },
      { id: 'hold', label: '✋ Halten' },
    ];
    for (const st of stances) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `insp-btn${armyStance === st.id ? ' primary' : ''}`;
      b.textContent = st.label;
      b.onclick = () => this.callbacks?.onSetArmyStance?.(st.id);
      stanceRow.appendChild(b);
    }
    this.inspectorEl.append(stanceLabel, stanceRow);

    if (totalLandSoldiers > 1 && soldier) {
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'insp-btn primary';
      allBtn.textContent = `⚔ Alle ${totalLandSoldiers} Soldaten gemeinsam befehlen`;
      allBtn.onclick = () => this.callbacks?.onCommandArmy?.();
      this.inspectorEl.appendChild(allBtn);
    }
  }

  showIslandInspector(data: IslandInspectorData): void {
    if (!this.inspectorEl) return;
    const ownedIslSig = this.ownedItems
      .filter((it) => isIslandItemId(it.itemId))
      .map((it) => `${it.itemId}=${it.count}`)
      .join(',');
    const sig = `island:${data.islandId}:${data.title}:${data.ownerKind}:${data.ownerName ?? ''}:${data.specialization ?? 'none'}:${data.equippedIslandItem ?? ''}:${ownedIslSig}:${data.fertilities.join(',')}:${data.deposits.trees}:${data.deposits.clay}:${data.deposits.iron}:${data.deposits.stone}:${data.deposits.fish}:${data.isPreview ? 1 : 0}`;
    if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') return;
    this.inspectorGuard.runOrDefer(() => {
      if (!this.inspectorEl) return;
      if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') return;
      this.lastInspectorSig = sig;
      this.renderIslandInspectorNow(data);
    });
  }

  private renderIslandInspectorNow(data: IslandInspectorData): void {
    if (!this.inspectorEl) return;
    this.inspectorEl.style.display = 'flex';
    this.inspectorEl.dataset['category'] =
      data.ownerKind === 'player'
        ? 'hub'
        : data.ownerKind === 'unclaimed'
          ? 'foreign-nature'
          : data.ownerKind === 'pirate'
            ? 'foreign-war'
            : 'foreign-neutral';
    this.inspectorEl.replaceChildren();

    const sizeLabel =
      data.tileCount >= 650 ? 'Große Insel' : data.tileCount >= 320 ? 'Mittlere Insel' : 'Kleine Insel';
    const sub = data.isPreview
      ? `Kontor-Vorschau · ${sizeLabel} (${data.tileCount} Felder)`
      : `${sizeLabel} · ${data.tileCount} Landfelder`;

    this.inspectorEl.appendChild(
      this.createInspectorHeader('🏝', data.title, sub, { x: data.centerX, y: data.centerY }),
    );

    if (
      !data.isPreview &&
      (data.ownerKind === 'player' || data.ownerKind === 'unclaimed') &&
      this.callbacks?.onRenameIsland
    ) {
      this.inspectorEl.appendChild(
        this.createRenameRow(data.title, 'Inselname eingeben…', (nextName) => {
          this.callbacks?.onRenameIsland?.(data.islandId, nextName);
        }),
      );
    }

    const status = document.createElement('div');
    if (data.ownerKind === 'unclaimed') {
      status.className = 'insp-status-banner ok';
      status.textContent = '⛵ Unbesiedelte Insel — steuere ein Schiff an die Küste und baue ein Kontor.';
    } else if (data.ownerKind === 'player') {
      status.className = 'insp-status-banner ok';
      status.textContent = '🏛 Deine Siedlung — diese Kulturen und Vorkommen stehen dir hier zur Verfügung.';
    } else {
      status.className = `insp-status-banner ${data.ownerKind === 'pirate' ? 'danger' : 'warn'}`;
      status.textContent = `⚑ Besiedelt von ${data.ownerName ?? 'fremder Partei'}`;
    }
    this.inspectorEl.appendChild(status);

    // Island Specialization & Island Item (owned player islands only)
    if (!data.isPreview && data.ownerKind === 'player' && this.callbacks?.onSetIslandSpecialization) {
      const curSpec = data.specialization ?? 'none';
      const specHead = document.createElement('div');
      specHead.className = 'insp-section-label';
      specHead.textContent = '⭐ Insel-Spezialisierung (400 G)';
      this.inspectorEl.appendChild(specHead);

      const specRow = document.createElement('div');
      specRow.className = 'insp-actions';
      for (const spec of ISLAND_SPECIALIZATIONS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = spec.id === curSpec ? 'insp-btn success' : 'insp-btn';
        btn.disabled = spec.id === curSpec;
        btn.textContent = `${spec.icon} ${spec.nameDe}`;
        btn.title = `${spec.descriptionDe}${spec.costGold > 0 ? ` (Kosten: ${spec.costGold} G)` : ''}`;
        btn.onclick = () => this.callbacks?.onSetIslandSpecialization?.(data.islandId, spec.id);
        specRow.appendChild(btn);
      }
      this.inspectorEl.appendChild(specRow);

      const activeSpecDef = ISLAND_SPECIALIZATIONS.find((s) => s.id === curSpec);
      if (activeSpecDef && curSpec !== 'none') {
        const specNote = document.createElement('div');
        specNote.className = 'diplo-meta';
        specNote.textContent = `Aktiv: ${activeSpecDef.icon} ${activeSpecDef.nameDe} — ${activeSpecDef.shortEffectDe}`;
        this.inspectorEl.appendChild(specNote);
      }

      const ownedIslandItems = this.ownedItems.filter((it) => isIslandItemId(it.itemId));
      if (data.equippedIslandItem || ownedIslandItems.length > 0) {
        const itemHead = document.createElement('div');
        itemHead.className = 'insp-section-label';
        itemHead.textContent = '✨ Insel-Privileg (Expeditions-Item)';
        this.inspectorEl.appendChild(itemHead);

        if (data.equippedIslandItem) {
          const curDef = EXPANSION_ITEM_BY_ID[data.equippedIslandItem];
          const curRow = document.createElement('div');
          curRow.className = 'insp-status-banner ok';
          curRow.style.display = 'flex';
          curRow.style.justifyContent = 'space-between';
          curRow.style.alignItems = 'center';
          curRow.style.gap = '6px';
          const txt = document.createElement('span');
          txt.textContent = `${curDef.icon} ${curDef.nameDe} (${curDef.shortBonusDe})`;
          const unequipBtn = document.createElement('button');
          unequipBtn.type = 'button';
          unequipBtn.className = 'insp-btn';
          unequipBtn.style.padding = '2px 7px';
          unequipBtn.style.flex = '0 0 auto';
          unequipBtn.textContent = 'Ablegen';
          unequipBtn.onclick = () => this.callbacks?.onEquipIslandItem?.(data.islandId, null);
          curRow.append(txt, unequipBtn);
          this.inspectorEl.appendChild(curRow);
        }

        if (ownedIslandItems.length > 0) {
          const eqRow = document.createElement('div');
          eqRow.className = 'insp-actions';
          for (const entry of ownedIslandItems) {
            const def = EXPANSION_ITEM_BY_ID[entry.itemId];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'insp-btn success';
            btn.textContent = `${def.icon} ${def.nameDe} ×${entry.count}`;
            btn.title = def.descriptionDe;
            btn.onclick = () => this.callbacks?.onEquipIslandItem?.(data.islandId, entry.itemId);
            eqRow.appendChild(btn);
          }
          this.inspectorEl.appendChild(eqRow);
        }
      }
    }

    // Fertility section
    const fertHead = document.createElement('div');
    fertHead.className = 'insp-section-label';
    fertHead.textContent = `🌱 Anbaubare Kulturen (${data.fertilities.length})`;
    this.inspectorEl.appendChild(fertHead);

    const fertWrap = document.createElement('div');
    fertWrap.className = 'insp-fert-chips';
    if (data.fertilities.length === 0) {
      const none = document.createElement('span');
      none.className = 'diplo-meta';
      none.textContent = 'Keine besonderen Fruchtbarkeiten bekannt.';
      fertWrap.appendChild(none);
    } else {
      for (const key of data.fertilities) {
        const chip = document.createElement('span');
        chip.className = 'insp-fert-chip';
        chip.textContent = `${FERTILITY_ICONS[key] ?? '🌱'} ${FERTILITY_LABELS_DE[key] ?? key}`;
        fertWrap.appendChild(chip);
      }
    }
    this.inspectorEl.appendChild(fertWrap);

    // Deposits & natural resources section
    const depHead = document.createElement('div');
    depHead.className = 'insp-section-label';
    depHead.textContent = '⛏ Rohstoffvorkommen & Natur';
    this.inspectorEl.appendChild(depHead);

    const depWrap = document.createElement('div');
    depWrap.className = 'insp-fert-chips';
    const depItems: Array<{ icon: string; label: string; count: number; highlight?: boolean }> = [
      { icon: '🧱', label: 'Lehm', count: data.deposits.clay, highlight: data.deposits.clay > 0 },
      { icon: '⛏', label: 'Eisen/Berg', count: data.deposits.iron, highlight: data.deposits.iron > 0 },
      { icon: '🪨', label: 'Stein', count: data.deposits.stone, highlight: data.deposits.stone > 0 },
      { icon: '🐟', label: 'Fischgründe', count: data.deposits.fish, highlight: data.deposits.fish > 0 },
      { icon: '🌲', label: 'Bäume', count: data.deposits.trees, highlight: data.deposits.trees >= 8 },
    ];
    for (const item of depItems) {
      const chip = document.createElement('span');
      chip.className = `insp-fert-chip deposit${item.count === 0 ? ' empty' : ''}`;
      chip.textContent = item.label === 'Bäume' ? `${item.icon} ${item.count} ${item.label}` : `${item.icon} ${item.count}× ${item.label}`;
      depWrap.appendChild(chip);
    }
    this.inspectorEl.appendChild(depWrap);
  }

  private buildInspectorSignature(info: BuildingInspectorInfo): string {
    return JSON.stringify(info, (key, val: unknown) => {
      if (typeof val === 'number') {
        if (key === 'progressRatio' || key === 'repairProgress' || key === 'constructionProgress') {
          return Math.round(val * 50);
        }
        if (
          key === 'constructionSecondsLeft' ||
          key === 'inputWaitSeconds' ||
          key === 'pickupWaitSeconds' ||
          key === 'avgInputWaitSeconds' ||
          key === 'avgPickupWaitSeconds'
        ) {
          return Math.round(val);
        }
      }
      return val;
    });
  }

  showInspector(info: BuildingInspectorInfo | null): void {
    if (!this.inspectorEl) return;
    if (!info) {
      this.lastInspectorSig = '';
      this.inspectorGuard.clearPending();
      this.inspectorEl.style.display = 'none';
      return;
    }
    const sig = this.buildInspectorSignature(info);
    if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') {
      return;
    }
    this.inspectorGuard.runOrDefer(() => {
      if (!this.inspectorEl) return;
      if (sig === this.lastInspectorSig && this.inspectorEl.style.display === 'flex') return;
      this.lastInspectorSig = sig;
      this.renderBuildingInspectorNow(info);
    });
  }

  private renderBuildingInspectorNow(info: BuildingInspectorInfo): void {
    if (!this.inspectorEl) return;
    this.inspectorEl.style.display = 'flex';
    this.inspectorEl.replaceChildren();

    const isForeign = info.isForeign ?? info.ownerId !== FACTIONS.PLAYER;
    if (isForeign) {
      this.renderForeignInspector(info);
      return;
    }

    const category = info.underConstruction
      ? 'construction'
      : info.residentialDetails
        ? 'residential'
        : info.hubInfo
          ? 'hub'
          : info.productionDetails
            ? 'production'
            : info.radiusInfo?.kind === 'combat' || info.buildingId === BUILDINGS.BARRACKS
              ? 'combat'
              : 'service';
    this.inspectorEl.dataset['category'] = category;

    const icon =
      category === 'construction'
        ? '🏗'
        : category === 'residential'
          ? '🏠'
          : category === 'hub'
            ? '🏛'
            : category === 'production'
              ? '⚙'
              : category === 'combat'
                ? '⚔'
                : '🏛';
    const catLabel =
      category === 'construction'
        ? 'Baustelle'
        : category === 'residential'
          ? `Wohnhaus · ${getTierNameDe(info.level)}`
          : category === 'hub'
            ? 'Lager & Marktkarren'
            : category === 'production'
              ? 'Produktionsbetrieb'
              : category === 'combat'
                ? 'Militär & Verteidigung'
                : 'Versorgung & Infrastruktur';

    const subtitleParts = [catLabel, `Pos (${info.x}, ${info.y})`];
    if (info.maxHp > 0 && info.hp < info.maxHp) {
      subtitleParts.push(`TP ${info.hp}/${info.maxHp}`);
    }
    const headerTitle =
      info.buildingId === BUILDINGS.WAREHOUSE && info.warehouseName ? info.warehouseName : info.name;
    this.inspectorEl.appendChild(
      this.createInspectorHeader(icon, headerTitle, subtitleParts.join(' · '), { x: info.x, y: info.y }),
    );

    if (info.buildingId === BUILDINGS.WAREHOUSE && this.callbacks?.onRenameWarehouse) {
      const currentWhName = info.warehouseName ?? info.name;
      this.inspectorEl.appendChild(
        this.createRenameRow(currentWhName, 'Kontor- / Inselname…', (nextName) => {
          this.callbacks?.onRenameWarehouse?.(info.id, nextName);
        }),
      );
    }

    if (info.onFire || info.plagued) {
      const alertBanner = document.createElement('div');
      alertBanner.className = 'insp-status-banner danger';
      alertBanner.textContent = info.onFire
        ? '🔥 ACHTUNG: Gebäude brennt! Feuerwehr in Reichweite nötig.'
        : '☣ ACHTUNG: Pest ausgebrochen! Arzt + Heilkräuter nötig.';
      this.inspectorEl.appendChild(alertBanner);
    }

    if (info.underConstruction) {
      const pct = Math.round((info.constructionProgress ?? 0) * 100);
      const secLeft = info.constructionSecondsLeft ?? 0;
      const wrap = document.createElement('div');
      wrap.className = 'repair-progress-box';
      const label = document.createElement('div');
      label.className = 'diplo-meta';
      label.style.color = '#fbbf24';
      label.textContent = `🏗 Baustelle im Bau… ${pct}% (noch ~${secLeft} s)`;
      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill build';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      wrap.append(label, track);
      this.inspectorEl.appendChild(wrap);
    }

    if (info.productionDetails && !info.underConstruction) {
      const pd = info.productionDetails;
      const bannerTone =
        pd.status === 'producing'
          ? 'ok'
          : pd.status === 'storage_full' || pd.status === 'no_road'
            ? 'danger'
            : 'warn';
      const banner = document.createElement('div');
      banner.className = `insp-status-banner ${bannerTone}`;
      banner.textContent = pd.statusLabel;
      this.inspectorEl.appendChild(banner);

      if (pd.status === 'producing') {
        const track = document.createElement('div');
        track.className = 'mini-progress-track';
        const fill = document.createElement('div');
        fill.className = 'mini-progress-fill';
        fill.style.width = `${Math.round(info.progressRatio * 100)}%`;
        track.appendChild(fill);
        this.inspectorEl.appendChild(track);
      }

      const effCls = pd.utilizationPct >= 70 ? 'bal-pos' : pd.utilizationPct >= 40 ? '' : 'bal-neg';
      const upkeepVal = info.paused
        ? `-${info.upkeepInactivePerMin ?? 0} G/Min`
        : `-${info.upkeepPerMin ?? 0} G/Min`;
      const upkeepSub =
        info.upkeepInactivePerMin !== undefined && info.upkeepPerMin !== undefined && info.upkeepPerMin > info.upkeepInactivePerMin
          ? info.paused
            ? `Aktiv: -${info.upkeepPerMin} G/Min`
            : `Pausiert: -${info.upkeepInactivePerMin} G/Min`
          : pd.ratePerMin > 0
            ? `Leistung: ${fmtRate(pd.ratePerMin)}/Min`
            : undefined;

      const inputWaitCls = pd.inputWaitSeconds >= 10 ? 'bal-neg' : pd.inputWaitSeconds > 0 ? '' : 'bal-pos';
      const inputWaitSub =
        pd.avgInputWaitSeconds > 0 ? `Ø Wartezeit: ${fmtSec(pd.avgInputWaitSeconds)}` : 'Versorgung flüssig';

      const outWaitCls = pd.outputWaitSeconds >= 18 ? 'bal-neg' : pd.outputWaitSeconds >= 8 ? '' : 'bal-pos';
      const pickupSub = pd.cartEnRoute
        ? '🚚 Marktkarren unterwegs!'
        : pd.pickupSamples > 0
          ? `Ø Abholung: ${fmtSec(pd.avgPickupWaitSeconds)}`
          : pd.outputWaitSeconds > 0
            ? 'Wartet auf freien Karren'
            : 'Keine Ware wartend';

      const grid = document.createElement('div');
      grid.className = 'insp-kpi-grid';
      grid.append(
        this.createKpiTile('Auslastung', `${pd.utilizationPct}%`, pd.ratePerMin > 0 ? `${fmtRate(pd.ratePerMin)}/Min max.` : undefined, effCls),
        this.createKpiTile('Unterhalt', upkeepVal, upkeepSub),
        this.createKpiTile('Wartet auf Rohstoff', fmtSec(pd.inputWaitSeconds), inputWaitSub, inputWaitCls),
        this.createKpiTile('Wartet auf Abholung', fmtSec(pd.outputWaitSeconds), pickupSub, outWaitCls),
      );
      this.inspectorEl.appendChild(grid);

      if (pd.recipeText) {
        const rec = document.createElement('div');
        rec.className = 'insp-recipe-line';
        rec.textContent = `Rezept: ${pd.recipeText}`;
        this.inspectorEl.appendChild(rec);
      }

      if (pd.depositMax !== undefined && pd.depositMax > 0) {
        const rem = Math.max(0, pd.depositRemaining ?? 0);
        const pct = Math.round((rem / pd.depositMax) * 100);
        const depWrap = document.createElement('div');
        depWrap.className = 'insp-slots-list';
        const row = document.createElement('div');
        row.className = 'insp-slot-row';
        const lbl = document.createElement('span');
        lbl.textContent = '⛏ Vorkommen';
        const bar = document.createElement('div');
        bar.className = 'mini-progress-track';
        const fill = document.createElement('div');
        fill.className = `mini-progress-fill${pct <= 20 ? ' warn' : ''}`;
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        const cnt = document.createElement('strong');
        cnt.textContent = `${rem}/${pd.depositMax}`;
        row.append(lbl, bar, cnt);
        depWrap.appendChild(row);
        this.inspectorEl.appendChild(depWrap);
      }

      if (pd.slots.length > 0) {
        const slotsWrap = document.createElement('div');
        slotsWrap.className = 'insp-slots-list';
        for (const sl of pd.slots) {
          const row = document.createElement('div');
          row.className = 'insp-slot-row';
          const lbl = document.createElement('span');
          const prefix = sl.role === 'input' ? 'Eingang' : 'Ausgang';
          lbl.textContent = `${prefix}: ${getGermanResourceName(sl.resId, this.lastGameData ?? undefined)}`;
          const bar = document.createElement('div');
          bar.className = 'mini-progress-track';
          const fill = document.createElement('div');
          fill.className = `mini-progress-fill${sl.role === 'output' && sl.amount >= sl.limit ? ' warn' : ''}`;
          fill.style.width = `${Math.min(100, Math.round((sl.amount / Math.max(1, sl.limit)) * 100))}%`;
          bar.appendChild(fill);
          const cnt = document.createElement('strong');
          cnt.textContent = `${sl.amount}/${sl.limit}`;
          row.append(lbl, bar, cnt);
          slotsWrap.appendChild(row);
        }
        this.inspectorEl.appendChild(slotsWrap);
      }
    }

    if (info.residentialDetails && !info.underConstruction) {
      const rd = info.residentialDetails;
      const trendSign = rd.happinessDeltaPerSec > 0 ? '+' : '';
      const trendCls = rd.happinessDeltaPerSec > 0 ? 'bal-pos' : rd.happinessDeltaPerSec < 0 ? 'bal-neg' : '';

      const kpiGrid = document.createElement('div');
      kpiGrid.className = 'insp-kpi-grid';
      kpiGrid.append(
        this.createKpiTile('Einwohner', `${info.inhabitants} / ${rd.maxInhabitants}`, `Stufe ${info.level}`),
        this.createKpiTile('Steuereinnahmen', `+${rd.taxIncomePerMin ?? 0} G/Min`, rd.hasRoad ? 'Straße OK' : '⚠ Straße fehlt', 'bal-pos'),
      );

      const happyRow = document.createElement('div');
      happyRow.className = 'econ-kv';
      const hLeft = document.createElement('span');
      hLeft.textContent = 'Zufriedenheit';
      const hRight = document.createElement('strong');
      hRight.className = trendCls;
      hRight.textContent = `${info.happiness}% (${trendSign}${rd.happinessDeltaPerSec}%/s)`;
      happyRow.append(hLeft, hRight);

      const hTrack = document.createElement('div');
      hTrack.className = 'mini-progress-track';
      const hFill = document.createElement('div');
      hFill.className = 'mini-progress-fill';
      hFill.style.width = `${Math.max(0, Math.min(100, info.happiness))}%`;
      hTrack.appendChild(hFill);

      const needsGrid = document.createElement('div');
      needsGrid.className = 'inspector-needs-grid';
      for (const n of rd.needs) {
        const pill = document.createElement('span');
        pill.className = n.satisfied ? 'need-pill ok' : 'need-pill miss';
        pill.textContent = `${n.satisfied ? '✓' : '✗'} ${n.label}`;
        if (n.detail) pill.title = n.detail;
        needsGrid.appendChild(pill);
      }

      const upg = document.createElement('div');
      upg.className = 'diplo-meta';
      upg.style.marginTop = '2px';
      upg.textContent = rd.upgradeHint;

      this.inspectorEl.append(kpiGrid, happyRow, hTrack, needsGrid, upg);
    }

    if (info.hubInfo) {
      const hi = info.hubInfo;
      const busy = hi.busyCarts ?? 0;
      const kpiGrid = document.createElement('div');
      kpiGrid.className = 'insp-kpi-grid';
      kpiGrid.append(
        this.createKpiTile(
          '🚚 Marktkarren',
          `${busy} / ${hi.marketCarts} aktiv`,
          busy >= hi.marketCarts ? 'Voll ausgelastet' : `${hi.marketCarts - busy} bereit`,
          busy >= hi.marketCarts ? 'bal-neg' : 'bal-pos',
        ),
        this.createKpiTile(
          'Ø Abholzeit (Insel)',
          fmtSec(hi.avgPickupWaitSec ?? 0),
          `${hi.waitingProducers ?? 0} Betriebe warten`,
          (hi.avgPickupWaitSec ?? 0) >= 18 ? 'bal-neg' : 'bal-pos',
        ),
      );
      this.inspectorEl.appendChild(kpiGrid);

      if (info.islandFertilities && info.islandFertilities.length > 0) {
        const fertLine = document.createElement('div');
        fertLine.className = 'insp-range-pill kind-harvest';
        fertLine.textContent = `🌱 Fruchtbarkeit: ${info.islandFertilities.join(', ')}`;
        this.inspectorEl.appendChild(fertLine);
      }

      if (hi.cartTasks && hi.cartTasks.length > 0) {
        const tasksBox = document.createElement('div');
        tasksBox.className = 'insp-cart-tasks';
        for (const task of hi.cartTasks) {
          const line = document.createElement('div');
          line.className = 'diplo-meta';
          line.textContent = `• ${task}`;
          tasksBox.appendChild(line);
        }
        this.inspectorEl.appendChild(tasksBox);
      }

      const sharedEntries = Object.entries(hi.sharedInventory)
        .filter(([, amt]) => amt > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8);
      if (sharedEntries.length > 0) {
        const cap = hi.storageLimit && Number.isFinite(hi.storageLimit) ? hi.storageLimit : 0;
        const capHint = document.createElement('div');
        capHint.className = 'diplo-meta';
        capHint.style.color = '#93c5fd';
        capHint.textContent = cap > 0 ? `Gemeinsames Insellager (Limit: ${cap}/Ware):` : 'Gemeinsames Insellager:';
        const stockGrid = document.createElement('div');
        stockGrid.className = 'insp-stock-chips';
        for (const [k, amt] of sharedEntries) {
          const chip = document.createElement('span');
          chip.className = cap > 0 && amt >= cap ? 'insp-stock-chip full' : 'insp-stock-chip';
          chip.textContent = `${getGermanResourceName(Number(k), this.lastGameData ?? undefined)}: ${cap > 0 ? `${amt}/${cap}` : amt}`;
          stockGrid.appendChild(chip);
        }
        this.inspectorEl.append(capHint, stockGrid);
      } else {
        const empty = document.createElement('div');
        empty.className = 'diplo-meta';
        empty.textContent = 'Insellager: leer';
        this.inspectorEl.appendChild(empty);
      }
    } else if (info.serviceDetails && !info.underConstruction) {
      const sd = info.serviceDetails;
      const callout = document.createElement('div');
      callout.className = 'insp-status-banner ok';
      callout.textContent = sd.note;
      this.inspectorEl.appendChild(callout);
      if ((info.upkeepPerMin ?? 0) > 0) {
        const upk = document.createElement('div');
        upk.className = 'diplo-meta';
        upk.textContent = `Laufender Unterhalt: -${info.upkeepPerMin} G/Min`;
        this.inspectorEl.appendChild(upk);
      }
    } else if (!info.residentialDetails && !info.productionDetails && !info.underConstruction) {
      const entries = Object.entries(info.storage)
        .filter(([, amt]) => amt > 0)
        .map(([k, amt]) => `${getGermanResourceName(Number(k), this.lastGameData ?? undefined)}: ${amt}`);
      if (entries.length > 0) {
        const stor = document.createElement('div');
        stor.className = 'diplo-meta';
        stor.textContent = `Lager: ${entries.join(', ')}`;
        this.inspectorEl.appendChild(stor);
      }
      if ((info.upkeepPerMin ?? 0) > 0) {
        const upk = document.createElement('div');
        upk.className = 'diplo-meta';
        upk.textContent = `Laufender Unterhalt: -${info.upkeepPerMin} G/Min`;
        this.inspectorEl.appendChild(upk);
      }
    }

    if (info.radiusInfo) {
      const ri = info.radiusInfo;
      const badge = document.createElement('div');
      badge.className = `insp-range-pill kind-${ri.kind}`;
      const sibText =
        ri.siblingCount > 0
          ? ` · +${ri.siblingCount} gleiche auf Karte markiert`
          : '';
      badge.textContent = `◉ ${ri.label} (Radius ${ri.radius})${sibText}`;
      this.inspectorEl.appendChild(badge);
    }

    if (info.repairing) {
      const pct = Math.round((info.repairProgress ?? 0) * 100);
      const wrap = document.createElement('div');
      wrap.className = 'repair-progress-box';
      const label = document.createElement('div');
      label.className = 'diplo-meta';
      label.style.color = '#38bdf8';
      label.textContent = `🔧 Reparatur läuft… ${pct}%`;
      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill repair';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      wrap.append(label, track);
      this.inspectorEl.appendChild(wrap);
    }

    const actions = document.createElement('div');
    actions.className = 'insp-actions';

    if (info.upgradeInfo && !isForeign && !info.underConstruction) {
      const up = info.upgradeInfo;
      const costText = Object.entries(up.costs)
        .filter(([, amt]) => amt > 0)
        .map(([k, amt]) => `${amt} ${getGermanResourceName(Number(k), this.lastGameData ?? undefined)}`)
        .join(', ');
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.id = 'btn-upgrade-building';
      upBtn.className = up.canAfford ? 'insp-btn success' : 'insp-btn';
      upBtn.disabled = !up.canAfford;
      upBtn.textContent = `⬆ ${up.label} (${up.benefitText})`;
      upBtn.title = `Kosten: ${costText}`;
      upBtn.onclick = () => this.callbacks?.onUpgradeBuilding?.(info.id);
      actions.appendChild(upBtn);

      const costLine = document.createElement('div');
      costLine.className = 'diplo-meta';
      costLine.style.width = '100%';
      const tierReqTxt =
        up.requiredTier !== undefined ? ` · ab ${getTierNameDe(up.requiredTier)}` : '';
      costLine.textContent = `Ausbaukosten: ${costText}${tierReqTxt}`;
      actions.appendChild(costLine);
    }

    if (isPlayerBuildableId(info.buildingId) && this.callbacks?.onCopyBuilding) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'insp-btn';
      copyBtn.textContent = '📋 Kopieren';
      copyBtn.title = 'Dieses Gebäude direkt erneut bauen (Pipette / Taste C)';
      copyBtn.onclick = () => this.callbacks?.onCopyBuilding?.(info.buildingId);
      actions.appendChild(copyBtn);
    }

    if (!isForeign && info.canPause && !info.underConstruction) {
      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.className = info.paused ? 'insp-btn success' : 'insp-btn';
      pauseBtn.textContent = info.paused ? '▶ Fortsetzen' : '⏸ Pausieren';
      pauseBtn.title = info.paused
        ? 'Betrieb wieder aufnehmen'
        : 'Betrieb anhalten und Unterhalt sparen';
      pauseBtn.onclick = () => this.callbacks?.onTogglePauseBuilding?.(info.id);
      actions.appendChild(pauseBtn);
    }

    if (
      !info.repairing &&
      !info.underConstruction &&
      !isForeign &&
      info.maxHp > 0 &&
      info.hp < info.maxHp &&
      !info.onFire
    ) {
      const repairBtn = document.createElement('button');
      repairBtn.type = 'button';
      repairBtn.className = 'insp-btn primary';
      const missing = info.maxHp - info.hp;
      const cost = Math.max(10, Math.ceil(missing * 0.25));
      const estSec = Math.max(4, Math.min(20, Math.round(missing / 20)));
      repairBtn.textContent = `🔧 Reparieren (-${cost} G · ~${estSec}s)`;
      repairBtn.onclick = () => this.callbacks?.onRepairBuilding?.(info.id);
      actions.appendChild(repairBtn);
    }

    if (!info.underConstruction && !isForeign && info.buildingId === BUILDINGS.RESIDENTIAL) {
      const massUpBtn = document.createElement('button');
      massUpBtn.type = 'button';
      massUpBtn.id = 'btn-upgrade-all-houses';
      massUpBtn.className = 'insp-btn success';
      massUpBtn.textContent = '⬆ Alle bereiten Häuser ausbauen';
      massUpBtn.title = 'Wertet alle aufstiegsbereiten Wohnhäuser auf dieser Insel gleichzeitig auf';
      massUpBtn.onclick = () => this.callbacks?.onUpgradeAllHouses?.();
      actions.appendChild(massUpBtn);
    }

    if (!info.underConstruction && !isForeign && info.buildingId === BUILDINGS.BARRACKS) {
      const recruitBtn = document.createElement('button');
      recruitBtn.type = 'button';
      recruitBtn.id = 'btn-recruit-soldier';
      recruitBtn.className = 'insp-btn primary';
      recruitBtn.textContent = '⚔ Schwertkämpfer (300 G · 1 Schwert)';
      recruitBtn.onclick = () => this.callbacks?.onRecruitSoldier?.(info.id, UNITS.SWORDSMAN);
      actions.appendChild(recruitBtn);

      const musketBtn = document.createElement('button');
      musketBtn.type = 'button';
      musketBtn.id = 'btn-recruit-musketeer';
      musketBtn.className = 'insp-btn primary';
      musketBtn.textContent = '🔫 Musketier (350 G · 1 Schwert · 1 Werkz.)';
      musketBtn.title = 'Fernkampf-Infanterie mit 6,5 Feldern Reichweite';
      musketBtn.onclick = () => this.callbacks?.onRecruitSoldier?.(info.id, UNITS.MUSKETEER);
      actions.appendChild(musketBtn);

      const siegeBtn = document.createElement('button');
      siegeBtn.type = 'button';
      siegeBtn.id = 'btn-recruit-siege';
      siegeBtn.className = 'insp-btn primary';
      siegeBtn.textContent = '💣 Belagerungskanone (500 G · 2 Kan. · 1 Werkz.)';
      siegeBtn.title = 'Schwere Belagerungsartillerie (7,5 Felder Reichweite · 38 Gebäudeschaden gegen Mauern & Kontore)';
      siegeBtn.onclick = () => this.callbacks?.onRecruitSoldier?.(info.id, UNITS.SIEGE_CANNON);
      actions.appendChild(siegeBtn);
    }

    if (actions.childElementCount > 0) {
      this.inspectorEl.appendChild(actions);
    }
  }

  private renderForeignInspector(info: BuildingInspectorInfo): void {
    if (!this.inspectorEl) return;
    const ownerKind =
      info.ownerKind ??
      (info.ownerId === FACTIONS.NATURE
        ? 'nature'
        : info.ownerId === FACTIONS.PIRATES
          ? 'pirate'
          : info.ownerId === FACTIONS.FREE_TRADER
            ? 'trader'
            : 'ai');
    const ownerName =
      info.ownerName ??
      (info.ownerId === FACTIONS.NATURE
        ? 'Natur'
        : info.ownerId === FACTIONS.AI_OPPONENT
          ? 'Vasco da Gama'
          : info.ownerId === FACTIONS.AI_OPPONENT_2
            ? 'Admiral Barbarossa'
            : info.ownerId === FACTIONS.FREE_TRADER
              ? 'Freihändler'
              : info.ownerId === FACTIONS.PIRATES
                ? 'Schwarze Korsaren'
                : `Fraktion #${info.ownerId}`);
    const stance = info.diplomaticStance;
    const isHostile = stance === 'war' || ownerKind === 'pirate';

    this.inspectorEl.dataset['category'] =
      ownerKind === 'nature'
        ? 'foreign-nature'
        : isHostile
          ? 'foreign-war'
          : stance === 'trade' || stance === 'alliance' || ownerKind === 'trader'
            ? 'foreign-ally'
            : 'foreign-neutral';

    const icon =
      ownerKind === 'nature'
        ? '🌿'
        : ownerKind === 'pirate'
          ? '🏴‍☠️'
          : ownerKind === 'trader'
            ? '⛵'
            : info.buildingId === BUILDINGS.WOODEN_TOWER
              ? '🛡'
              : info.buildingId === BUILDINGS.RESIDENTIAL
                ? '🏠'
                : info.buildingId === BUILDINGS.WAREHOUSE
                  ? '⚓'
                  : '🏛';

    const subLabel =
      ownerKind === 'nature'
        ? 'Natur-Objekt'
        : info.buildingId === BUILDINGS.RESIDENTIAL
          ? `Fremdes Wohnhaus · ${getTierNameDe(info.level)}`
          : 'Fremdes Gebäude';

    this.inspectorEl.appendChild(
      this.createInspectorHeader(icon, info.name, `${subLabel} · Pos (${info.x}, ${info.y})`, {
        x: info.x,
        y: info.y,
      }),
    );

    // Owner & diplomatic status banner
    const ownerBanner = document.createElement('div');
    const ownerCls =
      ownerKind === 'nature'
        ? 'owner-nature'
        : ownerKind === 'pirate'
          ? 'owner-pirate'
          : ownerKind === 'trader'
            ? 'owner-trader'
            : info.ownerId === FACTIONS.AI_OPPONENT_2
              ? 'owner-barbarossa'
              : 'owner-vasco';
    ownerBanner.className = `insp-owner-banner ${ownerCls}`;

    const ownerMeta = document.createElement('div');
    ownerMeta.className = 'insp-owner-meta';
    const ownerLbl = document.createElement('span');
    ownerLbl.className = 'insp-owner-label';
    ownerLbl.textContent = 'Eigentümer';
    const ownerVal = document.createElement('strong');
    ownerVal.className = 'insp-owner-name';
    const ownerPrefix =
      ownerKind === 'nature'
        ? '🌿'
        : ownerKind === 'pirate'
          ? '🏴‍☠️'
          : ownerKind === 'trader'
            ? '⛵'
            : info.ownerId === FACTIONS.AI_OPPONENT_2
              ? '⚔'
              : '👑';
    ownerVal.textContent = `${ownerPrefix} ${ownerName}`;
    ownerMeta.append(ownerLbl, ownerVal);

    const stanceBadge = document.createElement('span');
    if (ownerKind === 'nature') {
      stanceBadge.className = 'insp-stance-badge nature';
      stanceBadge.textContent = '🌿 Frei';
    } else if (isHostile) {
      stanceBadge.className = 'insp-stance-badge war';
      stanceBadge.textContent = ownerKind === 'pirate' ? '🏴‍☠️ Feindlich' : '⚔ Krieg';
    } else if (stance === 'alliance') {
      stanceBadge.className = 'insp-stance-badge alliance';
      stanceBadge.textContent = '🛡 Allianz';
    } else if (stance === 'trade' || ownerKind === 'trader') {
      stanceBadge.className = 'insp-stance-badge trade';
      stanceBadge.textContent = '🤝 Handel';
    } else {
      stanceBadge.className = 'insp-stance-badge neutral';
      stanceBadge.textContent = '⚖ Neutral';
    }
    ownerBanner.append(ownerMeta, stanceBadge);
    this.inspectorEl.appendChild(ownerBanner);

    if (info.maxHp > 0) {
      const hpRatio = Math.max(0, Math.min(1, info.hp / info.maxHp));
      const hpRow = document.createElement('div');
      hpRow.className = 'econ-kv';
      const hpLbl = document.createElement('span');
      hpLbl.textContent = 'Zustand (TP)';
      const hpVal = document.createElement('strong');
      hpVal.textContent = `${info.hp} / ${info.maxHp}`;
      hpRow.append(hpLbl, hpVal);

      const hpTrack = document.createElement('div');
      hpTrack.className = 'mini-progress-track';
      const hpFill = document.createElement('div');
      hpFill.className = `mini-progress-fill${hpRatio <= 0.2 ? ' warn' : ''}`;
      hpFill.style.width = `${Math.round(hpRatio * 100)}%`;
      if (hpRatio <= 0.2) hpFill.style.background = '#ef4444';
      else if (hpRatio <= 0.5) hpFill.style.background = '#f59e0b';
      hpTrack.appendChild(hpFill);
      this.inspectorEl.append(hpRow, hpTrack);

      if (info.buildingId === BUILDINGS.WAREHOUSE && isHostile && hpRatio <= 0.2) {
        const capBanner = document.createElement('div');
        capBanner.className = 'insp-status-banner ok';
        capBanner.textContent = '⚔ Kontor geschwächt (≤20 % TP) — bereit zur Eroberung durch Schwertkämpfer!';
        this.inspectorEl.appendChild(capBanner);
      }
    }

    if (info.onFire || info.plagued) {
      const alertBanner = document.createElement('div');
      alertBanner.className = 'insp-status-banner danger';
      alertBanner.textContent = info.onFire
        ? '🔥 Gebäude steht in Flammen.'
        : '☣ Seuche im Gebäude beobachtet.';
      this.inspectorEl.appendChild(alertBanner);
    }

    if (info.underConstruction) {
      const pct = Math.round((info.constructionProgress ?? 0) * 100);
      const wrap = document.createElement('div');
      wrap.className = 'repair-progress-box';
      const label = document.createElement('div');
      label.className = 'diplo-meta';
      label.style.color = '#fbbf24';
      label.textContent = `🏗 Fremde Baustelle im Bau… (${pct}%)`;
      const track = document.createElement('div');
      track.className = 'mini-progress-track';
      const fill = document.createElement('div');
      fill.className = 'mini-progress-fill build';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      wrap.append(label, track);
      this.inspectorEl.appendChild(wrap);
    }

    if (info.serviceDetails) {
      const callout = document.createElement('div');
      callout.className = `insp-status-banner ${isHostile ? 'warn' : 'ok'}`;
      callout.textContent = info.serviceDetails.note;
      this.inspectorEl.appendChild(callout);
    }

    if (info.radiusInfo) {
      const ri = info.radiusInfo;
      const badge = document.createElement('div');
      badge.className = `insp-range-pill kind-${ri.kind}`;
      badge.textContent = `◉ ${ri.label} (Radius ${ri.radius})`;
      this.inspectorEl.appendChild(badge);
    }

    if (ownerKind !== 'nature') {
      const privacyNote = document.createElement('div');
      privacyNote.className = 'diplo-meta';
      privacyNote.textContent =
        '🔒 Interne Betriebs-, Bevölkerungs- und Lagerdaten fremder Parteien sind nicht einsehbar.';
      this.inspectorEl.appendChild(privacyNote);
    }
  }

  private syncTabButtons(): void {
    if (this.tabsEl) {
      const buttons = this.tabsEl.querySelectorAll<HTMLButtonElement>('button[data-stats-tab]');
      for (const btn of buttons) {
        btn.classList.toggle('active', btn.dataset['statsTab'] === this.activeTab);
      }
    }
    if (this.overviewEl) this.overviewEl.style.display = this.activeTab === 'overview' ? 'flex' : 'none';
    if (this.flowsEl) this.flowsEl.style.display = this.activeTab === 'flows' ? 'flex' : 'none';
    if (this.chainsEl) this.chainsEl.style.display = this.activeTab === 'chains' ? 'flex' : 'none';
    if (this.chartsViewEl) this.chartsViewEl.style.display = this.activeTab === 'charts' ? 'flex' : 'none';
    if (this.achievementsViewEl) {
      this.achievementsViewEl.style.display = this.activeTab === 'achievements' ? 'flex' : 'none';
    }
  }

  private render(): void {
    const s = this.lastStats;
    if (!s) return;
    const achSig = [...this.unlockedAchievements].sort().join(',');
    const sig = `${this.activeTab}:${JSON.stringify(s)}:${JSON.stringify(this.lastTiers)}:${achSig}`;
    if (sig === this.lastStatsSig) return;
    this.lastStatsSig = sig;
    this.syncTabButtons();

    if (this.activeTab === 'overview') {
      this.renderOverview(s);
    } else if (this.activeTab === 'flows') {
      this.renderFlows(s);
    } else if (this.activeTab === 'chains') {
      this.renderChains(s);
    } else if (this.activeTab === 'charts') {
      this.renderCharts(s.history ?? []);
    } else {
      this.renderAchievements();
    }
  }

  private renderOverview(s: EconomyStats): void {
    if (this.balanceEl) {
      this.balanceEl.replaceChildren();
      const sign = s.netBalancePerMin >= 0 ? '+' : '';
      const cls = s.netBalancePerMin >= 0 ? 'bal-pos' : 'bal-neg';
      const mkRow = (label: string, value: string, valClass = ''): HTMLDivElement => {
        const row = document.createElement('div');
        row.className = 'econ-kv';
        const l = document.createElement('span');
        l.textContent = label;
        const v = document.createElement('strong');
        if (valClass) v.className = valClass;
        v.textContent = value;
        row.append(l, v);
        return row;
      };
      if (s.difficulty) {
        const diffLabel = DIFFICULTY_LABELS[s.difficulty] ?? s.difficulty;
        this.balanceEl.appendChild(mkRow('Schwierigkeit', diffLabel));
      }
      this.balanceEl.append(
        mkRow('Steuern / Min', `+${s.incomePerMin} G`, 'bal-pos'),
        mkRow('Unterhalt / Min', `-${s.upkeepPerMin} G`, s.upkeepPerMin > 0 ? 'bal-neg' : ''),
      );
      if ((s.soldierUpkeepPerMin ?? 0) > 0) {
        this.balanceEl.appendChild(mkRow('↳ davon Truppensold', `-${s.soldierUpkeepPerMin} G`, 'bal-neg'));
      }
      this.balanceEl.appendChild(mkRow('Netto-Bilanz', `${sign}${s.netBalancePerMin} G/Min`, cls));
      const storageTxt =
        s.storageLimit !== undefined && Number.isFinite(s.storageLimit)
          ? `Lagerlimit: ${s.storageLimit} / Ware`
          : 'Lagerlimit: Unbegrenzt';
      const sub = document.createElement('div');
      sub.className = 'diplo-meta';
      sub.textContent = `Betriebe aktiv: ${s.activeProducers} · Gebäude: ${s.buildingCount} · ${storageTxt}`;
      this.balanceEl.appendChild(sub);

      const curTax = s.taxRate ?? 1.0;
      const taxBox = document.createElement('div');
      taxBox.className = 'diplo-card';
      taxBox.style.marginTop = '4px';
      const taxHeader = document.createElement('div');
      taxHeader.className = 'econ-kv';
      const tLbl = document.createElement('span');
      tLbl.textContent = 'Steuersatz';
      const tVal = document.createElement('strong');
      tVal.style.color = '#f4d35e';
      tVal.textContent = `${Math.round(curTax * 100)}%`;
      taxHeader.append(tLbl, tVal);

      const taxRow = document.createElement('div');
      taxRow.className = 'tax-btn-row';
      let activeHint = '±0 %/s Zufriedenheit (Standard)';
      for (const step of TAX_STEPS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tax-btn';
        const isActive = Math.abs(curTax - step.rate) < 0.05;
        if (isActive) {
          btn.classList.add('active');
          activeHint = step.happyHint;
        }
        btn.textContent = step.label;
        btn.onclick = () => this.callbacks?.onSetTaxRate?.(step.rate);
        taxRow.appendChild(btn);
      }
      const taxHint = document.createElement('div');
      taxHint.className = 'diplo-meta';
      taxHint.textContent = activeHint;
      taxBox.append(taxHeader, taxRow, taxHint);
      this.balanceEl.appendChild(taxBox);

      const locked = Boolean(s.upgradesLocked);
      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = locked ? 'upgrade-lock-btn locked' : 'upgrade-lock-btn';
      lockBtn.textContent = locked
        ? '🔒 Aufstiege gesperrt (Klick: erlauben)'
        : '🔓 Aufstiege erlaubt (Klick: sperren)';
      lockBtn.title = 'Verhindert automatische Haus-Aufstiege, um Baumaterial & Versorgung zu schonen.';
      lockBtn.onclick = () => this.callbacks?.onSetUpgradeLock?.(!locked);
      this.balanceEl.appendChild(lockBtn);
    }

    if (this.logisticsEl) {
      this.logisticsEl.replaceChildren();
      const log = s.logistics;
      if (!log || log.totalCarts === 0) {
        const empty = document.createElement('div');
        empty.className = 'diplo-meta';
        empty.textContent = 'Baue ein Kontor, um Marktkarren für den Warentransport einzusetzen.';
        this.logisticsEl.appendChild(empty);
      } else {
        const card = document.createElement('div');
        card.className =
          log.status === 'congested'
            ? 'econ-callout warn'
            : log.status === 'busy'
              ? 'diplo-card'
              : 'econ-callout ok';

        const head = document.createElement('div');
        head.className = 'econ-kv';
        const hL = document.createElement('strong');
        hL.textContent = `🚚 Marktkarren: ${log.busyCarts} / ${log.totalCarts} aktiv`;
        const hR = document.createElement('strong');
        hR.className =
          log.status === 'congested' ? 'bal-neg' : log.status === 'ok' ? 'bal-pos' : '';
        hR.textContent =
          log.status === 'congested'
            ? '🔴 Stau!'
            : log.status === 'busy'
              ? '⚠ Ausgelastet'
              : '✓ Genug Karren';
        head.append(hL, hR);

        const track = document.createElement('div');
        track.className = 'mini-progress-track';
        const fill = document.createElement('div');
        fill.className = `mini-progress-fill${log.status === 'congested' ? ' warn' : ''}`;
        fill.style.width = `${log.utilizationPct}%`;
        track.appendChild(fill);

        const metrics = document.createElement('div');
        metrics.className = 'econ-kv';
        const mL = document.createElement('span');
        mL.textContent =
          log.completedPickups > 0
            ? `Ø Abhol-Wartezeit (${log.completedPickups}×)`
            : 'Ø Abhol-Wartezeit';
        const mR = document.createElement('strong');
        mR.className = log.avgPickupWaitSec >= 20 ? 'bal-neg' : log.avgPickupWaitSec > 0 ? 'bal-pos' : '';
        mR.textContent = log.completedPickups > 0 ? fmtSec(log.avgPickupWaitSec) : 'noch keine';
        metrics.append(mL, mR);

        const waitLine = document.createElement('div');
        waitLine.className = 'diplo-meta';
        waitLine.textContent =
          log.waitingProducers > 0
            ? `Aktuell warten ${log.waitingProducers} Betriebe auf Abholung (längste: ${fmtSec(log.currentMaxWaitSec)}).`
            : 'Aktuell wartet kein Betrieb auf Abholung.';

        const advice = document.createElement('div');
        advice.className = 'diplo-meta';
        advice.textContent =
          log.status === 'congested'
            ? 'Empfehlung: Baue ein weiteres Lagerzelt (+2 Karren) oder einen Marktplatz (+2 Karren) nahe den Betrieben.'
            : log.status === 'busy'
              ? 'Hinweis: Karren sind gut beschäftigt — bei weiterem Ausbau zusätzliches Lagerzelt einplanen.'
              : 'Waren werden zügig abgeholt — genug Transportkapazität vorhanden.';

        card.append(head, track, metrics, waitLine, advice);
        this.logisticsEl.appendChild(card);

        if (log.topWaiting.length > 0) {
          for (const w of log.topWaiting.slice(0, 4)) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = w.waitSeconds >= 20 ? 'bottleneck-btn' : 'logistics-wait-btn';
            const resName = getGermanResourceName(w.resId, this.lastGameData ?? undefined);
            const cartTag = w.cartEnRoute ? ' · 🚚 unterwegs' : '';
            btn.textContent = `📦 ${w.label}: ${w.amount}× ${resName} · wartet ${fmtSec(w.waitSeconds)}${cartTag}`;
            btn.onclick = () => this.callbacks?.onFocusLocation(w.x, w.y);
            this.logisticsEl.appendChild(btn);
          }
        }
      }
    }

    if (this.populationEl && s.population) {
      const pop = s.population;
      this.populationEl.replaceChildren();

      const capRatio = pop.maxInhabitants > 0 ? Math.min(1, pop.totalInhabitants / pop.maxInhabitants) : 0;
      const capLine = document.createElement('div');
      capLine.className = 'econ-kv';
      const capLabel = document.createElement('span');
      capLabel.textContent = `Bewohner (${pop.houseCount} Häuser)`;
      const capVal = document.createElement('strong');
      capVal.textContent = `${pop.totalInhabitants} / ${pop.maxInhabitants}`;
      capLine.append(capLabel, capVal);

      const capTrack = document.createElement('div');
      capTrack.className = 'mini-progress-track';
      const capFill = document.createElement('div');
      capFill.className = 'mini-progress-fill';
      capFill.style.width = `${Math.round(capRatio * 100)}%`;
      capTrack.appendChild(capFill);

      const popAdvice = document.createElement('div');
      popAdvice.className = 'diplo-meta';
      if (pop.houseCount === 0) {
        popAdvice.textContent = 'Noch keine Wohnhäuser — baue Häuser nahe Kontor/Marktplatz für Steuern & Stufenaufstieg.';
      } else if (pop.totalInhabitants >= pop.maxInhabitants) {
        popAdvice.textContent = `Wohnraum voll (${pop.avgHappiness}% Zufriedenheit) — baue mehr Wohnhäuser oder steige auf.`;
      } else {
        popAdvice.textContent = `Wachstum aktiv: ${pop.maxInhabitants - pop.totalInhabitants} freie Plätze · Ø Zufriedenheit ${pop.avgHappiness}%.`;
      }

      const foodNet = Math.round((pop.foodProductionPerMin - pop.foodDemandPerMin) * 10) / 10;
      const foodCard = document.createElement('div');
      foodCard.className = foodNet < 0 ? 'econ-callout warn' : 'econ-callout ok';
      const foodTitle = document.createElement('div');
      foodTitle.className = 'econ-kv';
      const fLeft = document.createElement('strong');
      fLeft.textContent = '🍽 Nahrung (Essen)';
      const fRight = document.createElement('strong');
      fRight.className = foodNet >= 0 ? 'bal-pos' : 'bal-neg';
      fRight.textContent = `${foodNet >= 0 ? '+' : ''}${fmtRate(foodNet)}/Min`;
      foodTitle.append(fLeft, fRight);

      const foodSub = document.createElement('div');
      foodSub.className = 'diplo-meta';
      foodSub.textContent =
        `Produktion: ${fmtRate(pop.foodProductionPerMin)}/Min · Bedarf: ${fmtRate(pop.foodDemandPerMin)}/Min ` +
        `(${pop.housesWithFood}/${pop.houseCount} Häuser versorgt)`;
      foodCard.append(foodTitle, foodSub);

      const nextTier = pop.unlockedTier + 1;
      const tierCard = document.createElement('div');
      tierCard.className = 'diplo-card';
      const tierHead = document.createElement('div');
      tierHead.className = 'econ-kv';
      const tL = document.createElement('span');
      tL.textContent = 'Freigeschaltete Stufe';
      const tV = document.createElement('strong');
      tV.style.color = '#f4d35e';
      tV.textContent = `${getTierNameDe(pop.unlockedTier)} (${pop.unlockedTier})`;
      tierHead.append(tL, tV);
      tierCard.appendChild(tierHead);
      if (nextTier <= TIER.ARISTOCRATS) {
        const hint = document.createElement('div');
        hint.className = 'diplo-meta';
        hint.textContent = TIER_UNLOCK_HINTS_DE[nextTier] ?? '';
        tierCard.appendChild(hint);
      }

      this.populationEl.append(capLine, capTrack, popAdvice, foodCard, tierCard);
      if (pop.houseCount > 0 && this.callbacks?.onUpgradeAllHouses) {
        const massBtn = document.createElement('button');
        massBtn.type = 'button';
        massBtn.className = 'insp-btn success';
        massBtn.style.width = '100%';
        massBtn.style.marginTop = '4px';
        massBtn.textContent = '⬆ Alle bereiten Häuser ausbauen';
        massBtn.onclick = () => this.callbacks?.onUpgradeAllHouses?.();
        this.populationEl.appendChild(massBtn);
      }
    }

    if (this.tiersEl) {
      const m = this.lastTiers[TIER.SAILORS] ?? 0;
      const p = this.lastTiers[TIER.PIONEERS] ?? 0;
      const se = this.lastTiers[TIER.SETTLERS] ?? 0;
      const c = this.lastTiers[TIER.CITIZENS] ?? 0;
      const me = this.lastTiers[TIER.MERCHANTS] ?? 0;
      const ar = this.lastTiers[TIER.ARISTOCRATS] ?? 0;
      this.tiersEl.textContent = `Matr: ${m} · Pion: ${p} · Sied: ${se} · Bürg: ${c} · Kaufl: ${me} · Arist: ${ar}`;
    }

    if (this.bottlenecksEl) {
      this.bottlenecksEl.replaceChildren();
      if (s.bottlenecks.length === 0) {
        const ok = document.createElement('div');
        ok.className = 'diplo-meta';
        ok.textContent = 'Keine Produktionsengpässe.';
        this.bottlenecksEl.appendChild(ok);
      } else {
        for (const w of s.bottlenecks) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'bottleneck-btn';
          const resName = w.missingResId
            ? ` (${getGermanResourceName(w.missingResId, this.lastGameData ?? undefined)})`
            : '';
          btn.textContent = `⚠ ${w.label}: ${REASON_TEXT[w.reason] ?? w.reason}${resName}`;
          btn.onclick = () => this.callbacks?.onFocusLocation(w.x, w.y);
          this.bottlenecksEl.appendChild(btn);
        }
      }
      if (this.ownedItems.length > 0) {
        const vaultHead = document.createElement('div');
        vaultHead.className = 'insp-section-label';
        vaultHead.style.marginTop = '8px';
        vaultHead.textContent = `✨ Schatztruhe / Expeditions-Items (${this.ownedItems.reduce((sum, e) => sum + e.count, 0)})`;
        this.bottlenecksEl.appendChild(vaultHead);

        const vaultWrap = document.createElement('div');
        vaultWrap.className = 'insp-fert-chips';
        for (const entry of this.ownedItems) {
          const def = EXPANSION_ITEM_BY_ID[entry.itemId];
          const chip = document.createElement('span');
          chip.className = 'insp-fert-chip';
          const scopeTag = def.scope === 'ship' ? '⛵' : '🏝';
          chip.textContent = `${def.icon} ${def.nameDe} ×${entry.count} (${scopeTag})`;
          chip.title = `${def.shortBonusDe} — ${def.descriptionDe}`;
          vaultWrap.appendChild(chip);
        }
        this.bottlenecksEl.appendChild(vaultWrap);
      }
    }
  }

  private renderCharts(history: readonly StatsHistoryPoint[]): void {
    if (!this.chartsEl) return;
    this.chartsEl.replaceChildren();
    if (history.length < 2) {
      const hint = document.createElement('div');
      hint.className = 'diplo-meta';
      hint.textContent = 'Verlaufsdaten werden alle 30 Sekunden automatisch aufgezeichnet — spiele kurz weiter, dann erscheinen hier deine Kurven.';
      this.chartsEl.appendChild(hint);
      return;
    }

    const specs: Array<{
      label: string;
      color: string;
      fill: string;
      values: number[];
      unit: string;
    }> = [
      {
        label: '💰 Goldverlauf',
        color: '#f4d35e',
        fill: 'rgba(244, 211, 94, 0.16)',
        values: history.map((h) => h.gold),
        unit: ' G',
      },
      {
        label: '⚖ Netto-Bilanz / Min',
        color: '#a78bfa',
        fill: 'rgba(167, 139, 250, 0.16)',
        values: history.map((h) => h.netBalance),
        unit: ' G/m',
      },
      {
        label: '👥 Einwohner',
        color: '#4ade80',
        fill: 'rgba(74, 222, 128, 0.16)',
        values: history.map((h) => h.inhabitants),
        unit: '',
      },
      {
        label: '⚔ Militärstärke',
        color: '#38bdf8',
        fill: 'rgba(56, 189, 248, 0.16)',
        values: history.map((h) => h.militaryPower),
        unit: '',
      },
    ];

    const svgNs = 'http://www.w3.org/2000/svg';
    const w = 260;
    const h = 60;
    const padX = 4;
    const padY = 5;

    for (const spec of specs) {
      const card = document.createElement('div');
      card.className = 'stats-chart-card';

      const minV = Math.min(...spec.values);
      const maxV = Math.max(...spec.values);
      const curV = spec.values[spec.values.length - 1] ?? 0;
      const span = Math.max(1, maxV - minV);

      const head = document.createElement('div');
      head.className = 'econ-kv';
      const lbl = document.createElement('span');
      lbl.textContent = spec.label;
      const val = document.createElement('strong');
      val.style.color = spec.color;
      val.textContent = `${curV}${spec.unit}`;
      head.append(lbl, val);

      const svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.setAttribute('class', 'stats-chart-svg');

      const pts: string[] = [];
      const n = spec.values.length;
      for (let i = 0; i < n; i++) {
        const x = padX + (i / Math.max(1, n - 1)) * (w - padX * 2);
        const norm = (spec.values[i]! - minV) / span;
        const y = h - padY - norm * (h - padY * 2);
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      }

      const area = document.createElementNS(svgNs, 'polygon');
      area.setAttribute(
        'points',
        `${padX},${h - padY} ${pts.join(' ')} ${(w - padX).toFixed(1)},${h - padY}`,
      );
      area.setAttribute('fill', spec.fill);
      svg.appendChild(area);

      const line = document.createElementNS(svgNs, 'polyline');
      line.setAttribute('points', pts.join(' '));
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', spec.color);
      line.setAttribute('stroke-width', '2.2');
      line.setAttribute('stroke-linejoin', 'round');
      line.setAttribute('stroke-linecap', 'round');
      svg.appendChild(line);

      const foot = document.createElement('div');
      foot.className = 'diplo-meta';
      foot.style.display = 'flex';
      foot.style.justifyContent = 'space-between';
      foot.textContent = `Min: ${minV}${spec.unit} · Max: ${maxV}${spec.unit} (${n} Messpunkte)`;

      card.append(head, svg, foot);
      this.chartsEl.appendChild(card);
    }
  }

  private renderAchievements(): void {
    if (!this.achievementsEl) return;
    this.achievementsEl.replaceChildren();

    const ratio = ACHIEVEMENTS.length > 0 ? this.unlockedAchievements.size / ACHIEVEMENTS.length : 0;
    const headerCard = document.createElement('div');
    headerCard.className = 'diplo-card';
    const topLine = document.createElement('div');
    topLine.className = 'econ-kv';
    const topLbl = document.createElement('strong');
    topLbl.textContent = '🏆 Medaillen-Vitrine';
    const topVal = document.createElement('strong');
    topVal.style.color = '#f4d35e';
    topVal.textContent = `${this.unlockedAchievements.size} / ${ACHIEVEMENTS.length}`;
    topLine.append(topLbl, topVal);
    const track = document.createElement('div');
    track.className = 'mini-progress-track';
    track.style.marginTop = '4px';
    const fill = document.createElement('div');
    fill.className = 'mini-progress-fill';
    fill.style.width = `${Math.round(ratio * 100)}%`;
    track.appendChild(fill);
    headerCard.append(topLine, track);
    this.achievementsEl.appendChild(headerCard);

    const grid = document.createElement('div');
    grid.className = 'stats-ach-grid';
    for (const ach of ACHIEVEMENTS) {
      const done = this.unlockedAchievements.has(ach.id);
      const badge = document.createElement('div');
      badge.className = done ? 'stats-ach-badge unlocked' : 'stats-ach-badge';
      badge.title = ach.description;

      const icon = document.createElement('span');
      icon.className = 'stats-ach-icon';
      icon.textContent = done ? ach.icon : '🔒';

      const body = document.createElement('div');
      const title = document.createElement('strong');
      title.style.display = 'block';
      title.style.color = done ? '#f4d35e' : '#cbd5e1';
      title.textContent = ach.title;
      const desc = document.createElement('span');
      desc.style.color = '#94a3b8';
      desc.textContent = ach.description;
      body.append(title, desc);

      badge.append(icon, body);
      grid.appendChild(badge);
    }
    this.achievementsEl.appendChild(grid);
  }

  private renderFlows(s: EconomyStats): void {
    if (!this.flowsEl) return;
    this.flowsEl.replaceChildren();

    const flows = s.resourceFlows ?? [];
    if (s.population) {
      const p = s.population;
      const foodNet = Math.round((p.foodProductionPerMin - p.foodDemandPerMin) * 10) / 10;
      const banner = document.createElement('div');
      banner.className = foodNet < 0 ? 'econ-callout warn' : 'econ-callout ok';
      const title = document.createElement('strong');
      title.textContent =
        foodNet < 0
          ? `⚠ Nahrungs-Defizit: ${fmtRate(foodNet)}/Min`
          : `✓ Nahrung gedeckt: +${fmtRate(foodNet)}/Min`;
      const desc = document.createElement('div');
      desc.className = 'diplo-meta';
      desc.textContent = `Bewohner-Bedarf: ${fmtRate(p.foodDemandPerMin)}/Min (${p.houseCount} Häuser × 1,0) · Erzeugung: ${fmtRate(p.foodProductionPerMin)}/Min`;
      banner.append(title, desc);
      this.flowsEl.appendChild(banner);
    }

    const table = document.createElement('div');
    table.className = 'econ-table';

    const head = document.createElement('div');
    head.className = 'econ-table-row econ-table-head';
    for (const label of ['Ware', 'Lager', 'Prod/m', 'Bed./m', 'Bilanz']) {
      const cell = document.createElement('span');
      cell.textContent = label;
      head.appendChild(cell);
    }
    table.appendChild(head);

    if (flows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'diplo-meta';
      empty.textContent = 'Noch keine Warenflüsse aktiv. Baue Kontor, Wohnhäuser und Betriebe.';
      this.flowsEl.append(table, empty);
      return;
    }

    for (const f of flows) {
      const row = document.createElement('div');
      row.className = 'econ-table-row';
      const nameCell = document.createElement('span');
      nameCell.className = 'econ-res-name';
      nameCell.textContent = getGermanResourceName(f.resId, this.lastGameData ?? undefined);
      if (f.producerCount > 0) {
        nameCell.title = `${f.activeProducerCount}/${f.producerCount} Betriebe aktiv · Bewohner-Bedarf: ${fmtRate(f.residentDemandPerMin)}/m · Betriebe-Bedarf: ${fmtRate(f.industryDemandPerMin)}/m`;
      } else {
        nameCell.title = `Bewohner-Bedarf: ${fmtRate(f.residentDemandPerMin)}/m · Betriebe-Bedarf: ${fmtRate(f.industryDemandPerMin)}/m`;
      }

      const stockCell = document.createElement('span');
      stockCell.textContent = String(f.stock);

      const prodCell = document.createElement('span');
      prodCell.textContent = f.productionPerMin > 0 ? `+${fmtRate(f.productionPerMin)}` : '0,0';

      const demCell = document.createElement('span');
      demCell.textContent = f.totalDemandPerMin > 0 ? `-${fmtRate(f.totalDemandPerMin)}` : '0,0';
      if (f.residentDemandPerMin > 0 && f.industryDemandPerMin > 0) {
        demCell.title = `Bewohner: ${fmtRate(f.residentDemandPerMin)}/m + Betriebe: ${fmtRate(f.industryDemandPerMin)}/m`;
      } else if (f.residentDemandPerMin > 0) {
        demCell.title = `Bewohner-Bedarf: ${fmtRate(f.residentDemandPerMin)}/m`;
      } else if (f.industryDemandPerMin > 0) {
        demCell.title = `Betriebe-Bedarf: ${fmtRate(f.industryDemandPerMin)}/m`;
      }

      const netCell = document.createElement('strong');
      netCell.className = f.netPerMin > 0 ? 'bal-pos' : f.netPerMin < 0 ? 'bal-neg' : '';
      netCell.textContent = `${f.netPerMin > 0 ? '+' : ''}${fmtRate(f.netPerMin)}`;

      row.append(nameCell, stockCell, prodCell, demCell, netCell);
      table.appendChild(row);
    }

    const legend = document.createElement('div');
    legend.className = 'diplo-meta';
    legend.textContent = 'Raten pro Minute bei 1× Spieltempo. Bedarf = Bewohner + weiterverarbeitende Betriebe.';
    this.flowsEl.append(table, legend);
  }

  private renderChains(s: EconomyStats): void {
    if (!this.chainsEl) return;
    this.chainsEl.replaceChildren();

    const counts = s.buildingCounts ?? {};
    const unlockedTier = s.population?.unlockedTier ?? TIER.SAILORS;
    const flowsByRes = new Map((s.resourceFlows ?? []).map((f) => [f.resId, f]));

    // Summary header for Production Chain Calculator
    let shortageCount = 0;
    let tightCount = 0;
    let stableCount = 0;
    for (const f of s.resourceFlows ?? []) {
      if (f.totalDemandPerMin <= 0 && f.productionPerMin <= 0) continue;
      if (f.netPerMin < -0.05) shortageCount++;
      else if (f.totalDemandPerMin > 0 && f.productionPerMin < f.totalDemandPerMin * 1.15) tightCount++;
      else if (f.productionPerMin > 0) stableCount++;
    }

    const summary = document.createElement('div');
    summary.className = 'insp-status-banner ' + (shortageCount > 0 ? 'danger' : tightCount > 0 ? 'warn' : 'ok');
    summary.textContent =
      shortageCount > 0
        ? `🔴 ${shortageCount} Mangel · ⚠ ${tightCount} Knapp · ✓ ${stableCount} Stabil — Klicke auf einen Betrieb zum direkten Bauen`
        : tightCount > 0
          ? `⚠ ${tightCount} Ketten knapp · ✓ ${stableCount} Stabil — Klicke auf einen Betrieb zum Erweitern`
          : `✓ Alle aktiven Produktionsketten stabil (${stableCount}) — Klicke auf einen Betrieb zum Bauen`;
    this.chainsEl.appendChild(summary);

    const groupedTiers = [TIER.SAILORS, TIER.PIONEERS, TIER.SETTLERS, TIER.CITIZENS, TIER.MERCHANTS];
    for (const tier of groupedTiers) {
      const chains = PRODUCTION_CHAINS.filter((c) => c.tier === tier);
      if (chains.length === 0) continue;

      const isLocked = tier > unlockedTier;
      const heading = document.createElement('div');
      heading.className = 'chain-tier-heading';
      heading.textContent = isLocked
        ? `🔒 Stufe ${tier}: ${getTierNameDe(tier)}`
        : `Stufe ${tier}: ${getTierNameDe(tier)}`;
      this.chainsEl.appendChild(heading);

      for (const chain of chains) {
        const card = document.createElement('div');
        card.className = isLocked ? 'chain-card locked' : 'chain-card';

        const top = document.createElement('div');
        top.className = 'econ-kv';
        const outTitle = document.createElement('strong');
        outTitle.textContent = chain.outputLabel;
        const flow = flowsByRes.get(chain.outputResId);
        const rateBadge = document.createElement('span');
        rateBadge.className = 'diplo-meta';

        let ratioPct = -1;
        let statusTone: 'ok' | 'warn' | 'danger' | 'neutral' = 'neutral';
        if (flow && (flow.productionPerMin > 0 || flow.totalDemandPerMin > 0)) {
          const prod = flow.productionPerMin;
          const dem = flow.totalDemandPerMin;
          if (dem > 0) {
            ratioPct = Math.max(0, Math.min(150, Math.round((prod / dem) * 100)));
            statusTone = prod < dem - 0.05 ? 'danger' : prod < dem * 1.15 ? 'warn' : 'ok';
          } else {
            ratioPct = 100;
            statusTone = 'ok';
          }
          const icon = statusTone === 'danger' ? '🔴' : statusTone === 'warn' ? '⚠' : '✓';
          rateBadge.textContent = `${icon} ${fmtRate(prod)}/${fmtRate(dem)}/m · Lager ${flow.stock}`;
          rateBadge.classList.add(flow.netPerMin < -0.05 ? 'bal-neg' : 'bal-pos');
        } else {
          rateBadge.textContent = chain.outputResId === RES.FOOD ? 'Nahrung' : 'Warenkette';
        }
        top.append(outTitle, rateBadge);
        card.appendChild(top);

        // Live supply coverage bar
        if (ratioPct >= 0) {
          const track = document.createElement('div');
          track.className = 'mini-progress-track';
          track.style.margin = '2px 0 4px';
          const fill = document.createElement('div');
          fill.className = 'mini-progress-fill';
          fill.style.width = `${Math.min(100, ratioPct)}%`;
          fill.style.background =
            statusTone === 'danger'
              ? '#ef4444'
              : statusTone === 'warn'
                ? '#f59e0b'
                : '#22c55e';
          track.appendChild(fill);
          card.appendChild(track);
        }

        const stepsRow = document.createElement('div');
        stepsRow.className = 'chain-steps';
        for (let i = 0; i < chain.steps.length; i++) {
          const st = chain.steps[i]!;
          if (i > 0) {
            const arrow = document.createElement('span');
            arrow.className = 'chain-arrow';
            arrow.textContent = '→';
            stepsRow.appendChild(arrow);
          }
          const built = st.buildingId !== undefined ? counts[st.buildingId] ?? 0 : -1;
          const canQuickBuild =
            !isLocked &&
            st.buildingId !== undefined &&
            isPlayerBuildableId(st.buildingId) &&
            Boolean(this.callbacks?.onCopyBuilding);

          if (canQuickBuild && st.buildingId !== undefined) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = built > 0 ? 'chain-step built' : 'chain-step';
            btn.style.cursor = 'pointer';
            btn.textContent = `${st.label} (${built}) +`;
            btn.title = `${st.label} direkt zum Bauen auswählen`;
            const bid = st.buildingId;
            btn.onclick = () => this.callbacks?.onCopyBuilding?.(bid);
            stepsRow.appendChild(btn);
          } else {
            const chip = document.createElement('span');
            chip.className = built > 0 ? 'chain-step built' : 'chain-step';
            chip.textContent = built >= 0 ? `${st.label} (${built})` : st.label;
            stepsRow.appendChild(chip);
          }
        }

        card.appendChild(stepsRow);
        if (chain.note) {
          const note = document.createElement('div');
          note.className = 'diplo-meta';
          note.textContent = chain.note;
          card.appendChild(note);
        }
        this.chainsEl.appendChild(card);
      }
    }
  }
}
