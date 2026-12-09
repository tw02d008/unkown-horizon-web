import { FACTIONS, RES, UNITS } from '../shared/constants';
import { getGermanResourceName } from '../shared/deNames';
import { FERTILITY_LABELS_DE, type FertilityKey } from '../shared/progression';
import { PanelRenderGuard } from './domStability';
import type {
  ArmyStance,
  DiplomacyEntry,
  GroundUnitSummary,
  ShipSummary,
  TradeRouteConfig,
  TradeRouteResourceOrder,
  WarehouseInfo,
} from '../shared/types';

export interface ShipPanelCallbacks {
  onSelectShip: (shipId: number | null) => void;
  onFocusShip: (shipId: number) => void;
  onCommandShip?: (shipId: number) => void;
  onSetShipEscort?: (shipId: number, targetShipId: number | null) => void;
  onStartShipPatrol?: (shipId: number, cancel?: boolean) => void;
  onSelectSettlement: (islandId: number) => void;
  onBuildShip: (unitTypeId: number) => void;
  onRepairShip: (shipId: number) => void;
  onEmbarkSoldiers?: (shipId: number) => void;
  onDisembarkSoldiers?: (shipId: number) => void;
  onCommandArmy?: () => void;
  onSetArmyStance?: (stance: ArmyStance) => void;
  onSetTradeRoute: (shipId: number, route: TradeRouteConfig) => void;
  onTransferShipCargo?: (
    shipId: number,
    warehouseId: number,
    resourceId: number,
    amount: number,
  ) => void;
  onTradeShipWithPartner?: (
    shipId: number,
    partnerKind: 'trader' | 'ai',
    partnerId: number,
    resourceId: number,
    amount: number,
  ) => void;
  onSetWarehouseTrade?: (
    warehouseId: number,
    resourceId: number,
    mode: 'none' | 'buy' | 'sell',
    limit: number,
  ) => void;
  onRenameWarehouse?: (warehouseId: number, name: string) => void;
}

const TRADE_RESOURCES: readonly { id: number; label: string }[] = [
  { id: RES.BOARDS, label: 'Bretter' },
  { id: RES.TOOLS, label: 'Werkzeug' },
  { id: RES.BRICKS, label: 'Ziegel' },
  { id: RES.FOOD, label: 'Nahrung' },
  { id: RES.TEXTILE, label: 'Textilien' },
  { id: RES.SALT, label: 'Salz' },
  { id: RES.LIQUOR, label: 'Spirituosen' },
  { id: RES.MEDICAL_HERBS, label: 'Heilkräuter' },
  { id: RES.TOBACCO_PRODUCTS, label: 'Tabakwaren' },
  { id: RES.CONDIMENTS, label: 'Speisewürze' },
  { id: RES.CONFECTIONERY, label: 'Süßwaren' },
  { id: RES.SWORD, label: 'Schwerter' },
  { id: RES.CANNON, label: 'Kanonen' },
];

export class ShipPanel {
  private readonly panelEl = document.getElementById('ship-panel');
  private readonly hudToggleBtn = document.getElementById('btn-ships') as HTMLButtonElement | null;
  private readonly closeBtn = document.getElementById('btn-ship-panel-close') as HTMLButtonElement | null;
  private readonly commandBtn = document.getElementById('btn-command-ship') as HTMLButtonElement | null;
  private readonly escortPatrolRow = document.getElementById('ship-escort-patrol-row');
  private readonly escortBtn = document.getElementById('btn-ship-escort') as HTMLButtonElement | null;
  private readonly patrolBtn = document.getElementById('btn-ship-patrol') as HTMLButtonElement | null;
  private readonly settlementSel = document.getElementById('settlement-select') as HTMLSelectElement | null;
  private readonly renameSettlementBtn = document.getElementById('btn-rename-settlement') as HTMLButtonElement | null;
  private readonly renameSettlementRow = document.getElementById('settlement-rename-row');
  private readonly renameSettlementInput = document.getElementById('settlement-rename-input') as HTMLInputElement | null;
  private readonly saveSettlementNameBtn = document.getElementById('btn-save-settlement-name') as HTMLButtonElement | null;
  private readonly settlementFertEl = document.getElementById('settlement-fertilities');
  private readonly shipSel = document.getElementById('ship-select') as HTMLSelectElement | null;
  private readonly shipHpEl = document.getElementById('ship-hp');
  private readonly shipStateEl = document.getElementById('ship-state');
  private readonly shipCargoEl = document.getElementById('ship-cargo');
  private readonly shipCargoBox = document.getElementById('ship-cargo-box');
  private readonly shipCargoStatusEl = document.getElementById('ship-cargo-status');
  private readonly shipCargoControlsEl = document.getElementById('ship-cargo-controls');
  private readonly shipCargoResSel = document.getElementById('ship-cargo-res') as HTMLSelectElement | null;
  private readonly cargoLoad1Btn = document.getElementById('btn-cargo-load-1') as HTMLButtonElement | null;
  private readonly cargoLoad5Btn = document.getElementById('btn-cargo-load-5') as HTMLButtonElement | null;
  private readonly cargoLoad10Btn = document.getElementById('btn-cargo-load-10') as HTMLButtonElement | null;
  private readonly cargoLoadMaxBtn = document.getElementById('btn-cargo-load-max') as HTMLButtonElement | null;
  private readonly cargoUnload1Btn = document.getElementById('btn-cargo-unload-1') as HTMLButtonElement | null;
  private readonly cargoUnload5Btn = document.getElementById('btn-cargo-unload-5') as HTMLButtonElement | null;
  private readonly cargoUnload10Btn = document.getElementById('btn-cargo-unload-10') as HTMLButtonElement | null;
  private readonly cargoUnloadAllBtn = document.getElementById('btn-cargo-unload-all') as HTMLButtonElement | null;
  private readonly shipCargoListEl = document.getElementById('ship-cargo-list');
  private readonly shipTradeBox = document.getElementById('ship-trade-box');
  private readonly shipTradeStatusEl = document.getElementById('ship-trade-status');
  private readonly shipTradeResSel = document.getElementById('ship-trade-res') as HTMLSelectElement | null;
  private readonly tradeBuy1Btn = document.getElementById('btn-trade-buy-1') as HTMLButtonElement | null;
  private readonly tradeBuy5Btn = document.getElementById('btn-trade-buy-5') as HTMLButtonElement | null;
  private readonly tradeSell1Btn = document.getElementById('btn-trade-sell-1') as HTMLButtonElement | null;
  private readonly tradeSell5Btn = document.getElementById('btn-trade-sell-5') as HTMLButtonElement | null;
  private readonly tradeSellAllBtn = document.getElementById('btn-trade-sell-all') as HTMLButtonElement | null;
  private readonly shipTroopsEl = document.getElementById('ship-troops');
  private readonly embarkBtn = document.getElementById('btn-embark-soldiers') as HTMLButtonElement | null;
  private readonly disembarkBtn = document.getElementById('btn-disembark-soldiers') as HTMLButtonElement | null;
  private readonly armyBox = document.getElementById('army-box');
  private readonly armySummaryEl = document.getElementById('army-summary');
  private readonly armyDefendBtn = document.getElementById('btn-army-defend') as HTMLButtonElement | null;
  private readonly armyAttackBtn = document.getElementById('btn-army-attack') as HTMLButtonElement | null;
  private readonly armyHoldBtn = document.getElementById('btn-army-hold') as HTMLButtonElement | null;
  private readonly commandArmyBtn = document.getElementById('btn-command-army') as HTMLButtonElement | null;
  private readonly focusBtn = document.getElementById('btn-focus-ship') as HTMLButtonElement | null;
  private readonly repairShipBtn = document.getElementById('btn-repair-ship') as HTMLButtonElement | null;
  private readonly buildShipBtn = document.getElementById('btn-build-ship') as HTMLButtonElement | null;
  private readonly buildFrigateBtn = document.getElementById('btn-build-frigate') as HTMLButtonElement | null;
  private readonly buildLineShipBtn = document.getElementById('btn-build-line-ship') as HTMLButtonElement | null;
  private readonly stopASel = document.getElementById('trade-stop-a') as HTMLSelectElement | null;
  private readonly stopBSel = document.getElementById('trade-stop-b') as HTMLSelectElement | null;
  private readonly resSel = document.getElementById('trade-res') as HTMLSelectElement | null;
  private readonly amtInput = document.getElementById('trade-amount') as HTMLInputElement | null;
  private readonly resSel2 = document.getElementById('trade-res-2') as HTMLSelectElement | null;
  private readonly amtInput2 = document.getElementById('trade-amount-2') as HTMLInputElement | null;
  private readonly waitFullChk = document.getElementById('trade-wait-full') as HTMLInputElement | null;
  private readonly routeToggleBtn = document.getElementById('btn-route-toggle') as HTMLButtonElement | null;
  private readonly routeBox = document.getElementById('trade-route-box');
  private readonly kontorTradeBox = document.getElementById('kontor-trade-box');
  private readonly kontorResSel = document.getElementById('kontor-trade-res') as HTMLSelectElement | null;
  private readonly kontorModeSel = document.getElementById('kontor-trade-mode') as HTMLSelectElement | null;
  private readonly kontorLimitInput = document.getElementById('kontor-trade-limit') as HTMLInputElement | null;
  private readonly kontorApplyBtn = document.getElementById('btn-kontor-trade-apply') as HTMLButtonElement | null;
  private readonly kontorListEl = document.getElementById('kontor-trade-list');

  private readonly renderGuard = new PanelRenderGuard(this.panelEl);
  private selectedShipId: number | null = null;
  private activeIslandId = 0;
  private ships: ShipSummary[] = [];
  private warehouses: WarehouseInfo[] = [];
  private routeCandidateWarehouses: WarehouseInfo[] = [];
  private islandFertilities: Record<number, string[]> = {};
  private playerSoldiersOnLand = 0;
  private armyStance: ArmyStance = 'defend';
  private callbacks: ShipPanelCallbacks | null = null;
  private collapsible = false;
  private drawerOpen = false;
  private hasData = false;
  private lastSettlementSig = '';
  private lastShipSelSig = '';
  private lastRouteStopsSig = '';
  private lastKontorTradeSig = '';
  private lastCargoResSig = '';
  private lastCargoListSig = '';
  private lastTradeResSig = '';

  setCollapsible(collapsible: boolean): void {
    this.collapsible = collapsible;
    if (collapsible) {
      this.drawerOpen = false;
    }
    this.syncVisibility();
  }

  setVisible(open: boolean): void {
    this.drawerOpen = open;
    this.syncVisibility();
  }

  isVisible(): boolean {
    if (!this.hasData) return false;
    return this.collapsible ? this.drawerOpen : true;
  }

  toggleVisible(): boolean {
    this.setVisible(!this.drawerOpen);
    return this.drawerOpen;
  }

  private syncVisibility(): void {
    const showPanel = this.hasData && (!this.collapsible || this.drawerOpen);
    if (this.panelEl) {
      this.panelEl.style.display = showPanel ? 'flex' : 'none';
    }
    if (this.hudToggleBtn) {
      this.hudToggleBtn.classList.toggle('active', showPanel);
      this.hudToggleBtn.textContent =
        this.ships.length > 0 ? `⛵ Flotte (${this.ships.length})` : '⛵ Flotte';
    }
  }

  bind(callbacks: ShipPanelCallbacks): void {
    this.callbacks = callbacks;
    if (this.closeBtn) {
      this.closeBtn.onclick = () => this.setVisible(false);
    }
    const commitRename = (): void => {
      if (!this.renameSettlementInput || !this.renameSettlementRow) return;
      const wh = this.warehouses.find((w) => w.islandId === this.activeIslandId) ?? this.warehouses[0];
      const next = this.renameSettlementInput.value.trim().replace(/\s+/g, ' ');
      if (wh && next.length > 0 && next !== wh.name) {
        this.callbacks?.onRenameWarehouse?.(wh.id, next);
      }
      this.renameSettlementRow.style.display = 'none';
      this.renameSettlementInput.blur();
    };
    if (this.renameSettlementBtn) {
      this.renameSettlementBtn.onclick = () => {
        if (!this.renameSettlementRow || !this.renameSettlementInput) return;
        const wh = this.warehouses.find((w) => w.islandId === this.activeIslandId) ?? this.warehouses[0];
        if (!wh) return;
        const opening = this.renameSettlementRow.style.display === 'none';
        this.renameSettlementRow.style.display = opening ? 'flex' : 'none';
        if (opening) {
          this.renameSettlementInput.value = wh.name;
          this.renameSettlementInput.focus();
          this.renameSettlementInput.select();
        }
      };
    }
    if (this.saveSettlementNameBtn) {
      this.saveSettlementNameBtn.onclick = () => commitRename();
    }
    if (this.renameSettlementInput) {
      this.renameSettlementInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commitRename();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          if (this.renameSettlementRow) this.renameSettlementRow.style.display = 'none';
          this.renameSettlementInput?.blur();
        }
      });
      this.renameSettlementInput.addEventListener('keyup', (e) => e.stopPropagation());
    }
    if (this.commandBtn) {
      this.commandBtn.onclick = () => {
        if (this.selectedShipId !== null) {
          this.callbacks?.onCommandShip?.(this.selectedShipId);
          if (this.collapsible) this.setVisible(false);
        }
      };
    }
    if (this.escortBtn) {
      this.escortBtn.onclick = () => {
        const ship = this.ships.find((s) => s.id === this.selectedShipId);
        if (!ship) return;
        if (ship.escortShipId) {
          this.callbacks?.onSetShipEscort?.(ship.id, null);
          return;
        }
        const others = this.ships.filter((s) => s.id !== ship.id);
        const target = others.find((s) => s.unitTypeId !== UNITS.FRIGATE) ?? others[0];
        if (target) {
          this.callbacks?.onSetShipEscort?.(ship.id, target.id);
        }
      };
    }
    if (this.patrolBtn) {
      this.patrolBtn.onclick = () => {
        const ship = this.ships.find((s) => s.id === this.selectedShipId);
        if (!ship) return;
        this.callbacks?.onStartShipPatrol?.(ship.id, Boolean(ship.patrolActive));
        if (!ship.patrolActive && this.collapsible) this.setVisible(false);
      };
    }
    if (this.embarkBtn) {
      this.embarkBtn.onclick = () => {
        if (this.selectedShipId !== null) {
          this.callbacks?.onEmbarkSoldiers?.(this.selectedShipId);
        }
      };
    }
    if (this.disembarkBtn) {
      this.disembarkBtn.onclick = () => {
        if (this.selectedShipId !== null) {
          this.callbacks?.onDisembarkSoldiers?.(this.selectedShipId);
        }
      };
    }
    if (this.armyDefendBtn) {
      this.armyDefendBtn.onclick = () => this.callbacks?.onSetArmyStance?.('defend');
    }
    if (this.armyAttackBtn) {
      this.armyAttackBtn.onclick = () => this.callbacks?.onSetArmyStance?.('attack');
    }
    if (this.armyHoldBtn) {
      this.armyHoldBtn.onclick = () => this.callbacks?.onSetArmyStance?.('hold');
    }
    if (this.commandArmyBtn) {
      this.commandArmyBtn.onclick = () => {
        this.callbacks?.onCommandArmy?.();
        if (this.collapsible) this.setVisible(false);
      };
    }
    for (const sel of [this.resSel, this.kontorResSel]) {
      if (!sel) continue;
      sel.replaceChildren();
      for (const r of TRADE_RESOURCES) {
        const opt = document.createElement('option');
        opt.value = String(r.id);
        opt.textContent = r.label;
        sel.appendChild(opt);
      }
    }
    if (this.resSel2) {
      this.resSel2.replaceChildren();
      const noneOpt = document.createElement('option');
      noneOpt.value = '0';
      noneOpt.textContent = '— Keine 2. Ware —';
      this.resSel2.appendChild(noneOpt);
      for (const r of TRADE_RESOURCES) {
        const opt = document.createElement('option');
        opt.value = String(r.id);
        opt.textContent = r.label;
        this.resSel2.appendChild(opt);
      }
    }
    if (this.kontorApplyBtn) {
      this.kontorApplyBtn.onclick = () => this.applyKontorTrade();
    }

    if (this.settlementSel) {
      this.settlementSel.onchange = () => {
        if (!this.settlementSel) return;
        const iid = Number.parseInt(this.settlementSel.value, 10);
        if (Number.isFinite(iid)) this.callbacks?.onSelectSettlement(iid);
      };
    }

    if (this.shipSel) {
      this.shipSel.onchange = () => {
        if (!this.shipSel) return;
        const sid = Number.parseInt(this.shipSel.value, 10);
        this.selectedShipId = Number.isFinite(sid) ? sid : null;
        this.callbacks?.onSelectShip(this.selectedShipId);
        this.renderDetails();
      };
    }

    if (this.focusBtn) {
      this.focusBtn.onclick = () => {
        if (this.selectedShipId !== null) this.callbacks?.onFocusShip(this.selectedShipId);
      };
    }

    if (this.buildShipBtn) {
      this.buildShipBtn.onclick = () => this.callbacks?.onBuildShip(UNITS.HUKER_SHIP);
    }

    if (this.buildFrigateBtn) {
      this.buildFrigateBtn.onclick = () => this.callbacks?.onBuildShip(UNITS.FRIGATE);
    }
    if (this.buildLineShipBtn) {
      this.buildLineShipBtn.onclick = () => this.callbacks?.onBuildShip(UNITS.SHIP_OF_THE_LINE);
    }

    if (this.repairShipBtn) {
      this.repairShipBtn.onclick = () => {
        if (this.selectedShipId !== null) this.callbacks?.onRepairShip(this.selectedShipId);
      };
    }

    if (this.routeToggleBtn) {
      this.routeToggleBtn.onclick = () => this.toggleRoute();
    }

    const bindTransferBtn = (btn: HTMLButtonElement | null, amount: number, unloadAll = false): void => {
      if (!btn) return;
      btn.onclick = () => {
        const ship = this.ships.find((s) => s.id === this.selectedShipId);
        if (!ship || !ship.nearWarehouseId) return;
        const resId = unloadAll
          ? 0
          : Number.parseInt(this.shipCargoResSel?.value ?? String(RES.BOARDS), 10);
        if (!unloadAll && !Number.isFinite(resId)) return;
        this.callbacks?.onTransferShipCargo?.(ship.id, ship.nearWarehouseId, resId, amount);
      };
    };
    bindTransferBtn(this.cargoLoad1Btn, 1);
    bindTransferBtn(this.cargoLoad5Btn, 5);
    bindTransferBtn(this.cargoLoad10Btn, 10);
    bindTransferBtn(this.cargoLoadMaxBtn, 999);
    bindTransferBtn(this.cargoUnload1Btn, -1);
    bindTransferBtn(this.cargoUnload5Btn, -5);
    bindTransferBtn(this.cargoUnload10Btn, -10);
    bindTransferBtn(this.cargoUnloadAllBtn, -999, true);

    const bindDirectTradeBtn = (btn: HTMLButtonElement | null, amount: number, sellAll = false): void => {
      if (!btn) return;
      btn.onclick = () => {
        const ship = this.ships.find((s) => s.id === this.selectedShipId);
        const partner = ship?.nearTradePartner;
        if (!ship || !partner) return;
        const resId = sellAll
          ? 0
          : Number.parseInt(this.shipTradeResSel?.value ?? String(RES.TOOLS), 10);
        if (!sellAll && !Number.isFinite(resId)) return;
        this.callbacks?.onTradeShipWithPartner?.(ship.id, partner.kind, partner.partnerId, resId, amount);
      };
    };
    bindDirectTradeBtn(this.tradeBuy1Btn, 1);
    bindDirectTradeBtn(this.tradeBuy5Btn, 5);
    bindDirectTradeBtn(this.tradeSell1Btn, -1);
    bindDirectTradeBtn(this.tradeSell5Btn, -5);
    bindDirectTradeBtn(this.tradeSellAllBtn, -999, true);
  }

  setSelectedShipId(shipId: number | null): void {
    this.selectedShipId = shipId;
    if (this.shipSel && shipId !== null) {
      this.shipSel.value = String(shipId);
    }
    this.renderDetails();
  }

  getSelectedShipId(): number | null {
    return this.selectedShipId;
  }

  private localPlayerId: number = FACTIONS.PLAYER;

  setLocalPlayerId(ownerId: number): void {
    this.localPlayerId = ownerId;
  }

  update(
    allShips: ShipSummary[],
    allWarehouses: WarehouseInfo[],
    activeIslandId: number,
    hasBoatBuilder: boolean,
    allGroundUnits: GroundUnitSummary[] = [],
    armyStance: ArmyStance = 'defend',
    diplomacy: readonly DiplomacyEntry[] = [],
    islandFertilities?: Record<number, string[]>,
  ): void {
    const pid = this.localPlayerId;
    const ships = allShips.filter((s) => s.ownerId === pid);
    const warehouses = allWarehouses.filter((w) => w.ownerId === pid);
    const tradeablePartnerIds = new Set<number>(
      diplomacy
        .filter((d) => d.stanceWithPlayer === 'trade' || d.stanceWithPlayer === 'alliance')
        .map((d) => d.factionId),
    );
    const foreignPartnerWarehouses = allWarehouses.filter(
      (w) => w.ownerId !== pid && tradeablePartnerIds.has(w.ownerId),
    );
    const routeCandidates = [...warehouses, ...foreignPartnerWarehouses];

    this.ships = ships;
    this.warehouses = warehouses;
    this.routeCandidateWarehouses = routeCandidates;
    this.activeIslandId = activeIslandId;
    if (islandFertilities) this.islandFertilities = islandFertilities;
    this.playerSoldiersOnLand = allGroundUnits.filter((u) => u.ownerId === pid).length;
    this.armyStance = armyStance;

    if (this.selectedShipId === null && ships[0]) {
      this.selectedShipId = ships[0].id;
    }

    this.hasData = ships.length > 0 || warehouses.length > 0 || this.playerSoldiersOnLand > 0;
    this.syncVisibility();

    if (this.settlementSel) {
      const setSig = warehouses.map((w) => `${w.islandId}:${w.name}`).join('|');
      if (setSig !== this.lastSettlementSig) {
        this.lastSettlementSig = setSig;
        this.settlementSel.replaceChildren();
        for (const w of warehouses) {
          const opt = document.createElement('option');
          opt.value = String(w.islandId);
          opt.textContent = w.name;
          if (w.islandId === activeIslandId) opt.selected = true;
          this.settlementSel.appendChild(opt);
        }
      } else if (!this.renderGuard.hasFocusedInput() && this.settlementSel.value !== String(activeIslandId)) {
        this.settlementSel.value = String(activeIslandId);
      }
      this.settlementSel.disabled = warehouses.length === 0;
    }

    if (this.settlementFertEl) {
      const ferts = this.islandFertilities[activeIslandId];
      if (ferts && ferts.length > 0) {
        const labels = ferts.map((f) => FERTILITY_LABELS_DE[f as FertilityKey] ?? f);
        this.settlementFertEl.textContent = `🌱 ${labels.join(', ')}`;
        this.settlementFertEl.style.display = 'block';
      } else {
        this.settlementFertEl.style.display = 'none';
      }
    }

    if (this.shipSel) {
      const shipSig = ships.map((s) => `${s.id}:${s.name}`).join('|');
      if (shipSig !== this.lastShipSelSig) {
        this.lastShipSelSig = shipSig;
        this.shipSel.replaceChildren();
        for (const s of ships) {
          const opt = document.createElement('option');
          opt.value = String(s.id);
          opt.textContent = s.name;
          if (s.id === this.selectedShipId) opt.selected = true;
          this.shipSel.appendChild(opt);
        }
      } else if (
        !this.renderGuard.hasFocusedInput() &&
        this.selectedShipId !== null &&
        this.shipSel.value !== String(this.selectedShipId)
      ) {
        this.shipSel.value = String(this.selectedShipId);
      }
    }

    const routeSig = routeCandidates.map((w) => `${w.id}:${w.ownerId}:${w.name}`).join('|');
    if (routeSig !== this.lastRouteStopsSig) {
      this.lastRouteStopsSig = routeSig;
      for (const sel of [this.stopASel, this.stopBSel]) {
        if (!sel) continue;
        const prev = sel.value;
        sel.replaceChildren();
        for (const w of routeCandidates) {
          const opt = document.createElement('option');
          opt.value = String(w.id);
          opt.textContent = w.ownerId === this.localPlayerId ? w.name : `🤝 ${w.name}`;
          sel.appendChild(opt);
        }
        if (prev && routeCandidates.some((w) => String(w.id) === prev)) {
          sel.value = prev;
        } else if (sel === this.stopBSel && routeCandidates[1]) {
          sel.value = String(routeCandidates[1].id);
        }
      }
    }

    if (this.buildShipBtn) {
      this.buildShipBtn.style.display = hasBoatBuilder ? 'block' : 'none';
    }
    if (this.buildFrigateBtn) {
      this.buildFrigateBtn.style.display = hasBoatBuilder ? 'block' : 'none';
    }
    if (this.buildLineShipBtn) {
      this.buildLineShipBtn.style.display = hasBoatBuilder ? 'block' : 'none';
    }

    if (this.routeBox) {
      this.routeBox.style.display = routeCandidates.length >= 2 ? 'flex' : 'none';
    }
    if (this.kontorTradeBox) {
      this.kontorTradeBox.style.display = warehouses.length > 0 ? 'flex' : 'none';
    }

    this.renderDetails();
    this.renderArmyBox();
    this.renderGuard.runOrDefer(() => this.renderKontorTradeList());
  }

  private getActiveWarehouse(): WarehouseInfo | null {
    return (
      this.warehouses.find((w) => w.islandId === this.activeIslandId) ??
      this.warehouses[0] ??
      null
    );
  }

  private applyKontorTrade(): void {
    const wh = this.getActiveWarehouse();
    if (!wh) return;
    const resId = Number.parseInt(this.kontorResSel?.value ?? String(RES.BOARDS), 10);
    const modeVal = this.kontorModeSel?.value;
    const mode: 'none' | 'buy' | 'sell' =
      modeVal === 'buy' || modeVal === 'sell' ? modeVal : 'none';
    const limit = Math.max(0, Math.min(200, Number.parseInt(this.kontorLimitInput?.value ?? '15', 10) || 0));
    if (Number.isFinite(resId)) {
      this.callbacks?.onSetWarehouseTrade?.(wh.id, resId, mode, limit);
    }
  }

  private renderKontorTradeList(): void {
    if (!this.kontorListEl) return;
    const wh = this.getActiveWarehouse();
    const entries = wh?.tradeOffers
      ? Object.entries(wh.tradeOffers).filter(([, offer]) => offer && offer.mode !== 'none')
      : [];
    const sig = `${wh?.id ?? -1}|${entries.map(([k, o]) => `${k}:${o.mode}:${o.limit}`).join('|')}`;
    if (sig === this.lastKontorTradeSig) return;
    this.lastKontorTradeSig = sig;

    this.kontorListEl.replaceChildren();
    if (!wh) return;

    for (const [k, offer] of entries) {
      const resId = Number.parseInt(k, 10);
      const row = document.createElement('div');
      row.className = 'ship-row';
      const label = document.createElement('span');
      label.className = 'diplo-meta';
      const prefix = offer.mode === 'sell' ? 'Verkauf' : 'Ankauf';
      const sym = offer.mode === 'sell' ? '>' : '<';
      label.textContent = `${prefix}: ${getGermanResourceName(resId)} ${sym} ${offer.limit}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '✕';
      del.style.padding = '2px 7px';
      del.onclick = () => this.callbacks?.onSetWarehouseTrade?.(wh.id, resId, 'none', 0);
      row.append(label, del);
      this.kontorListEl.appendChild(row);
    }
  }

  private renderDetails(): void {
    const ship = this.ships.find((s) => s.id === this.selectedShipId) ?? null;
    if (!ship) {
      if (this.shipHpEl) this.shipHpEl.textContent = 'TP: -';
      if (this.shipStateEl) this.shipStateEl.textContent = 'Kein Schiff gewählt';
      if (this.shipCargoEl) this.shipCargoEl.textContent = '-';
      if (this.shipCargoBox) this.shipCargoBox.style.display = 'none';
      if (this.shipTradeBox) this.shipTradeBox.style.display = 'none';
      if (this.shipTroopsEl) this.shipTroopsEl.textContent = 'Truppen an Bord: -';
      if (this.embarkBtn) this.embarkBtn.style.display = 'none';
      if (this.disembarkBtn) this.disembarkBtn.style.display = 'none';
      if (this.repairShipBtn) this.repairShipBtn.style.display = 'none';
      if (this.commandBtn) this.commandBtn.style.display = 'none';
      if (this.escortPatrolRow) this.escortPatrolRow.style.display = 'none';
      return;
    }

    if (this.commandBtn) this.commandBtn.style.display = 'block';
    const isLineShip = ship.unitTypeId === UNITS.SHIP_OF_THE_LINE;
    const isFrigate = ship.unitTypeId === UNITS.FRIGATE || isLineShip;
    if (this.escortPatrolRow) {
      this.escortPatrolRow.style.display = isFrigate ? 'flex' : 'none';
    }
    if (isFrigate && this.escortBtn) {
      const others = this.ships.filter((s) => s.id !== ship.id);
      const escorted = ship.escortShipId ? others.find((s) => s.id === ship.escortShipId) : undefined;
      if (escorted) {
        this.escortBtn.disabled = false;
        this.escortBtn.textContent = `🛡 Eskorte aus`;
        this.escortBtn.title = `Beendet Eskorte von ${escorted.name}`;
      } else {
        const pref = others.find((s) => s.unitTypeId !== UNITS.FRIGATE && s.unitTypeId !== UNITS.SHIP_OF_THE_LINE) ?? others[0];
        this.escortBtn.disabled = !pref;
        this.escortBtn.textContent = pref ? `🛡 Eskorte` : '🛡 Kein Ziel';
        this.escortBtn.title = pref ? `Eskortiert ${pref.name}` : 'Kein zweites Schiff vorhanden';
      }
    }
    if (isFrigate && this.patrolBtn) {
      this.patrolBtn.textContent = ship.patrolActive ? '⏹ Patrouille' : '🔁 Patrouille';
    }

    if (this.shipHpEl) {
      const kindLabel = isLineShip ? 'Linienschiff' : isFrigate ? 'Kriegsschiff' : 'Handelsschiff';
      this.shipHpEl.textContent = `${kindLabel} · TP: ${ship.hp} / ${ship.maxHp}`;
    }

    if (this.repairShipBtn) {
      if (ship.repairing) {
        const pct = Math.round((ship.repairProgress ?? 0) * 100);
        this.repairShipBtn.style.display = 'block';
        this.repairShipBtn.disabled = true;
        this.repairShipBtn.textContent = `🔧 Repariert… ${pct}%`;
      } else {
        this.repairShipBtn.disabled = false;
        this.repairShipBtn.textContent = '🔧 Schiff reparieren (Werft)';
        this.repairShipBtn.style.display = ship.hp < ship.maxHp ? 'block' : 'none';
      }
    }

    const isTouchUi = typeof document !== 'undefined' && document.documentElement.classList.contains('touch-ui');
    const stateLabel = ship.repairing
      ? `🔧 In Werftreparatur (${Math.round((ship.repairProgress ?? 0) * 100)}%)`
      : ship.escortShipId
        ? '🛡 Eskortiert Handelsschiff'
        : ship.patrolActive
          ? '🔁 Auf Seepatrouille'
          : ship.state === 'SAILING'
            ? 'Segelt'
            : ship.state === 'TRADING'
              ? 'Verlädt am Kontor'
              : ship.tradeRoute?.enabled
                ? 'Handelsroute aktiv'
                : isTouchUi
                  ? 'Vor Anker (Tippe Ziel oder Schiff)'
                  : 'Vor Anker (Rechtsklick: Segeln)';
    if (this.shipStateEl) this.shipStateEl.textContent = stateLabel;

    const totalCargo = Object.values(ship.cargo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
    if (this.shipCargoEl) {
      const cargoEntries = Object.entries(ship.cargo)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `${v} ${getGermanResourceName(Number(k))}`);
      this.shipCargoEl.textContent =
        cargoEntries.length > 0
          ? `📦 Ladung (${totalCargo}/${ship.capacity}): ${cargoEntries.join(' · ')}`
          : `📦 Ladung: 0 / ${ship.capacity}`;
    }
    this.renderGuard.runOrDefer(() => {
      this.renderCargoBox(ship, totalCargo);
      this.renderTradeBox(ship, totalCargo);
    });

    const embarked = ship.embarkedCount ?? 0;
    const capacity = ship.troopCapacity ?? 0;
    if (this.shipTroopsEl) {
      this.shipTroopsEl.textContent = `⚔ Truppen an Bord: ${embarked} / ${capacity}`;
    }
    if (this.embarkBtn) {
      this.embarkBtn.style.display = capacity > 0 ? 'block' : 'none';
      this.embarkBtn.disabled = embarked >= capacity || this.playerSoldiersOnLand <= 0;
    }
    if (this.disembarkBtn) {
      this.disembarkBtn.style.display = embarked > 0 ? 'block' : 'none';
      this.disembarkBtn.disabled = embarked <= 0;
    }

    if (this.routeToggleBtn) {
      const active = Boolean(ship.tradeRoute?.enabled);
      this.routeToggleBtn.textContent = active ? 'Handelsroute stoppen' : 'Handelsroute starten';
      this.routeToggleBtn.classList.toggle('active', active);
    }
  }

  private renderCargoBox(ship: ShipSummary, totalCargo: number): void {
    if (!this.shipCargoBox) return;
    this.shipCargoBox.style.display = 'flex';

    const nearWh = ship.nearWarehouseId
      ? this.warehouses.find((w) => w.id === ship.nearWarehouseId) ?? null
      : null;

    if (!ship.nearWarehouseId || !nearWh) {
      if (this.shipCargoStatusEl) {
        this.shipCargoStatusEl.textContent = '⚓ Segle nah an ein eigenes Kontor, um Waren zu laden/entladen.';
      }
      if (this.shipCargoControlsEl) this.shipCargoControlsEl.style.display = 'none';
      return;
    }

    if (this.shipCargoStatusEl) {
      this.shipCargoStatusEl.textContent = `📦 Verladung · ${nearWh.name} (${totalCargo}/${ship.capacity})`;
    }
    if (this.shipCargoControlsEl) {
      this.shipCargoControlsEl.style.display = 'flex';
    }

    const whRes = nearWh.resources ?? {};
    const resIds = new Set<number>(TRADE_RESOURCES.map((r) => r.id));
    for (const [k, v] of Object.entries(whRes)) {
      const id = Number.parseInt(k, 10);
      if (Number.isFinite(id) && id !== RES.GOLD && v > 0) resIds.add(id);
    }
    for (const [k, v] of Object.entries(ship.cargo)) {
      const id = Number.parseInt(k, 10);
      if (Number.isFinite(id) && id !== RES.GOLD && v > 0) resIds.add(id);
    }
    const orderedIds = [...resIds].sort((a, b) => {
      const aHas = (whRes[a] ?? 0) + (ship.cargo[a] ?? 0) > 0 ? 0 : 1;
      const bHas = (whRes[b] ?? 0) + (ship.cargo[b] ?? 0) > 0 ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      const aIdx = TRADE_RESOURCES.findIndex((r) => r.id === a);
      const bIdx = TRADE_RESOURCES.findIndex((r) => r.id === b);
      if (aIdx >= 0 && bIdx >= 0) return aIdx - bIdx;
      if (aIdx >= 0) return -1;
      if (bIdx >= 0) return 1;
      return a - b;
    });

    if (this.shipCargoResSel) {
      this.shipCargoResSel.onchange = () => this.renderDetails();
      if (!this.renderGuard.hasFocusedInput()) {
        const prevVal = this.shipCargoResSel.value;
        const resSig = orderedIds.map((id) => `${id}:${whRes[id] ?? 0}:${ship.cargo[id] ?? 0}`).join('|');
        if (resSig !== this.lastCargoResSig) {
          this.lastCargoResSig = resSig;
          this.shipCargoResSel.replaceChildren();
          for (const id of orderedIds) {
            const opt = document.createElement('option');
            opt.value = String(id);
            const inWh = whRes[id] ?? 0;
            const onShip = ship.cargo[id] ?? 0;
            opt.textContent = `${getGermanResourceName(id)} (Lager: ${inWh} · Bord: ${onShip})`;
            this.shipCargoResSel.appendChild(opt);
          }
          if (prevVal && orderedIds.some((id) => String(id) === prevVal)) {
            this.shipCargoResSel.value = prevVal;
          }
        }
      }
    }

    const selResId = Number.parseInt(this.shipCargoResSel?.value ?? String(RES.BOARDS), 10);
    const availWh = Number.isFinite(selResId) ? (whRes[selResId] ?? 0) : 0;
    const onShipSel = Number.isFinite(selResId) ? (ship.cargo[selResId] ?? 0) : 0;
    const freeShip = Math.max(0, ship.capacity - totalCargo);

    for (const btn of [this.cargoLoad1Btn, this.cargoLoad5Btn, this.cargoLoad10Btn, this.cargoLoadMaxBtn]) {
      if (btn) btn.disabled = availWh <= 0 || freeShip <= 0;
    }
    for (const btn of [this.cargoUnload1Btn, this.cargoUnload5Btn, this.cargoUnload10Btn]) {
      if (btn) btn.disabled = onShipSel <= 0;
    }
    if (this.cargoUnloadAllBtn) {
      this.cargoUnloadAllBtn.disabled = totalCargo <= 0;
    }

    if (this.shipCargoListEl) {
      const cargoItems = Object.entries(ship.cargo)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => [Number.parseInt(k, 10), v] as const);
      const listSig = `${ship.id}:${nearWh.id}:${cargoItems.map(([k, v]) => `${k}=${v}`).join('|')}`;
      if (listSig !== this.lastCargoListSig) {
        this.lastCargoListSig = listSig;
        this.shipCargoListEl.replaceChildren();
        for (const [resId, amt] of cargoItems) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'ship-cargo-chip';
          chip.title = `Alle ${amt} ${getGermanResourceName(resId)} in „${nearWh.name}“ abladen`;
          chip.textContent = `⬇ ${amt} ${getGermanResourceName(resId)}`;
          chip.onclick = () => this.callbacks?.onTransferShipCargo?.(ship.id, nearWh.id, resId, -amt);
          this.shipCargoListEl.appendChild(chip);
        }
      }
    }
  }

  private renderTradeBox(ship: ShipSummary, totalCargo: number): void {
    if (!this.shipTradeBox) return;
    const tp = ship.nearTradePartner;
    if (!tp) {
      this.shipTradeBox.style.display = 'none';
      return;
    }
    this.shipTradeBox.style.display = 'flex';
    if (this.shipTradeStatusEl) {
      this.shipTradeStatusEl.textContent = `⚖ Direkthandel · ${tp.name}`;
    }

    const resIds = new Set<number>(TRADE_RESOURCES.map((r) => r.id));
    for (const k of Object.keys(tp.stock)) {
      const id = Number.parseInt(k, 10);
      if (Number.isFinite(id) && id !== RES.GOLD) resIds.add(id);
    }
    for (const [k, v] of Object.entries(ship.cargo)) {
      const id = Number.parseInt(k, 10);
      if (Number.isFinite(id) && id !== RES.GOLD && v > 0) resIds.add(id);
    }
    const orderedIds = [...resIds].sort((a, b) => {
      const aHas = (tp.stock[a] ?? 0) + (ship.cargo[a] ?? 0) > 0 ? 0 : 1;
      const bHas = (tp.stock[b] ?? 0) + (ship.cargo[b] ?? 0) > 0 ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      const aIdx = TRADE_RESOURCES.findIndex((r) => r.id === a);
      const bIdx = TRADE_RESOURCES.findIndex((r) => r.id === b);
      if (aIdx >= 0 && bIdx >= 0) return aIdx - bIdx;
      if (aIdx >= 0) return -1;
      if (bIdx >= 0) return 1;
      return a - b;
    });

    if (this.shipTradeResSel) {
      this.shipTradeResSel.onchange = () => this.renderDetails();
      if (!this.renderGuard.hasFocusedInput()) {
        const prevVal = this.shipTradeResSel.value;
        const sig = `${tp.kind}:${tp.partnerId}:${orderedIds.map((id) => `${id}:${tp.stock[id] ?? 0}:${ship.cargo[id] ?? 0}:${tp.buyPrices[id] ?? 0}`).join('|')}`;
        if (sig !== this.lastTradeResSig) {
          this.lastTradeResSig = sig;
          this.shipTradeResSel.replaceChildren();
          for (const id of orderedIds) {
            const opt = document.createElement('option');
            opt.value = String(id);
            const avail = tp.stock[id] ?? 0;
            const onBoard = ship.cargo[id] ?? 0;
            const buyP = tp.buyPrices[id] ?? 12;
            const sellP = tp.sellPrices[id] ?? 8;
            opt.textContent = `${getGermanResourceName(id)} (${avail} · K:${buyP}G / V:${sellP}G · Bord:${onBoard})`;
            this.shipTradeResSel.appendChild(opt);
          }
          if (prevVal && orderedIds.some((id) => String(id) === prevVal)) {
            this.shipTradeResSel.value = prevVal;
          }
        }
      }
    }

    const selId = Number.parseInt(this.shipTradeResSel?.value ?? String(RES.TOOLS), 10);
    const avail = Number.isFinite(selId) ? (tp.stock[selId] ?? 0) : 0;
    const onShip = Number.isFinite(selId) ? (ship.cargo[selId] ?? 0) : 0;
    const freeShip = Math.max(0, ship.capacity - totalCargo);

    if (this.tradeBuy1Btn) this.tradeBuy1Btn.disabled = avail <= 0 || freeShip <= 0;
    if (this.tradeBuy5Btn) this.tradeBuy5Btn.disabled = avail <= 0 || freeShip <= 0;
    if (this.tradeSell1Btn) this.tradeSell1Btn.disabled = onShip <= 0;
    if (this.tradeSell5Btn) this.tradeSell5Btn.disabled = onShip <= 0;
    if (this.tradeSellAllBtn) this.tradeSellAllBtn.disabled = totalCargo <= 0;
  }

  private renderArmyBox(): void {
    const embarkedTotal = this.ships.reduce((sum, s) => sum + (s.embarkedCount ?? 0), 0);
    const totalSoldiers = this.playerSoldiersOnLand + embarkedTotal;
    if (this.armyBox) {
      this.armyBox.style.display = totalSoldiers > 0 ? 'flex' : 'none';
    }
    if (this.armySummaryEl) {
      this.armySummaryEl.textContent = `⚔ Armee: ${this.playerSoldiersOnLand} an Land · ${embarkedTotal} auf Schiffen`;
    }
    this.armyDefendBtn?.classList.toggle('active', this.armyStance === 'defend');
    this.armyAttackBtn?.classList.toggle('active', this.armyStance === 'attack');
    this.armyHoldBtn?.classList.toggle('active', this.armyStance === 'hold');
    if (this.commandArmyBtn) {
      this.commandArmyBtn.disabled = this.playerSoldiersOnLand <= 0;
      this.commandArmyBtn.textContent =
        this.playerSoldiersOnLand > 0
          ? `⚔ Alle Soldaten befehlen (${this.playerSoldiersOnLand})`
          : '⚔ Keine Soldaten an Land';
    }
  }

  private toggleRoute(): void {
    const ship = this.ships.find((s) => s.id === this.selectedShipId);
    if (!ship || this.routeCandidateWarehouses.length < 2) return;

    const currentlyEnabled = Boolean(ship.tradeRoute?.enabled);
    if (currentlyEnabled) {
      this.callbacks?.onSetTradeRoute(ship.id, { enabled: false, stops: [] });
      return;
    }

    const whA = Number.parseInt(this.stopASel?.value ?? '', 10);
    const whB = Number.parseInt(this.stopBSel?.value ?? '', 10);
    const resId = Number.parseInt(this.resSel?.value ?? String(RES.BOARDS), 10);
    const amount = Math.max(1, Math.min(50, Number.parseInt(this.amtInput?.value ?? '10', 10) || 10));
    if (!Number.isFinite(whA) || !Number.isFinite(whB) || whA === whB) return;

    const resId2 = Number.parseInt(this.resSel2?.value ?? '0', 10);
    const amount2 = Math.max(1, Math.min(50, Number.parseInt(this.amtInput2?.value ?? '8', 10) || 8));
    const waitUntilFull = Boolean(this.waitFullChk?.checked);

    const loadOrders: TradeRouteResourceOrder[] = [{ resourceId: resId, mode: 'load', amount }];
    const unloadOrders: TradeRouteResourceOrder[] = [{ resourceId: resId, mode: 'unload', amount }];
    if (Number.isFinite(resId2) && resId2 > 0 && resId2 !== resId) {
      loadOrders.push({ resourceId: resId2, mode: 'load', amount: amount2 });
      unloadOrders.push({ resourceId: resId2, mode: 'unload', amount: amount2 });
    }

    this.callbacks?.onSetTradeRoute(ship.id, {
      enabled: true,
      stops: [
        { warehouseId: whA, resourceId: resId, mode: 'load', amount, orders: loadOrders, waitUntilFull },
        { warehouseId: whB, resourceId: resId, mode: 'unload', amount, orders: unloadOrders, waitUntilFull },
      ],
    });
  }
}
