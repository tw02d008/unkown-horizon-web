import { isAiFaction, isHumanFaction } from '../../shared/constants';
import type { BuildingInstanceData, GameData, TradeRouteResourceOrder, TradeRouteStop } from '../../shared/types';
import type { ShipEntity } from '../entities/ShipEntity';
import type { WaterPathfinder } from '../pathfinding/WaterPathfinder';
import type { WorldGrid } from '../world/Grid';
import type { PlayerWallet, SettlementInventory } from './Storage';

const TRADE_DOCK_WAIT_TICKS = 24;
const WAIT_UNTIL_FULL_RETRY_TICKS = 32;
const MAX_WAIT_UNTIL_FULL_RETRIES = 10; // ~20 seconds max wait so ships never deadlock permanently

export interface WarehouseLookup {
  getWarehouseBuilding(id: number): BuildingInstanceData | undefined;
  getWarehouseInventory(id: number): SettlementInventory | undefined;
  getWallet?: (ownerId: number) => PlayerWallet | undefined;
  canTradeOwners?: (ownerA: number, ownerB: number) => boolean;
  areAllies?: (ownerA: number, ownerB: number) => boolean;
  gameData?: GameData;
  windAngleDeg?: number;
  windStrength?: number;
}

export function getStopOrders(stop: TradeRouteStop): TradeRouteResourceOrder[] {
  if (stop.orders && stop.orders.length > 0) {
    return stop.orders;
  }
  return [{ resourceId: stop.resourceId, mode: stop.mode, amount: stop.amount }];
}

function getResourceTradeUnitPrice(resId: number, gameData?: GameData): number {
  const val = gameData?.resources[resId]?.value;
  return typeof val === 'number' && val > 0 ? val : 12;
}

function executeStopOrders(
  ship: ShipEntity,
  stop: TradeRouteStop,
  wh: BuildingInstanceData,
  inv: SettlementInventory,
  lookup: WarehouseLookup,
): { transferred: boolean; allSatisfied: boolean } {
  const orders = getStopOrders(stop);
  const isForeign = wh.ownerId !== ship.ownerId;
  if (isForeign && lookup.canTradeOwners && !lookup.canTradeOwners(ship.ownerId, wh.ownerId)) {
    return { transferred: false, allSatisfied: true };
  }

  const shipWallet = lookup.getWallet?.(ship.ownerId);
  const whWallet = lookup.getWallet?.(wh.ownerId);
  const allied = isForeign && Boolean(lookup.areAllies?.(ship.ownerId, wh.ownerId));
  let transferred = false;
  let allSatisfied = true;

  for (let i = 0; i < orders.length; i++) {
    const ord = orders[i];
    if (!ord || ord.amount <= 0) continue;

    if (ord.mode === 'load') {
      const currentCargo = ship.getCargo(ord.resourceId);
      const remainingTarget = stop.waitUntilFull ? Math.max(0, ord.amount - currentCargo) : ord.amount;
      if (remainingTarget <= 0) continue;

      const avail = inv.get(ord.resourceId);
      let take = Math.min(avail, remainingTarget);

      if (isForeign && take > 0) {
        const basePrice = getResourceTradeUnitPrice(ord.resourceId, lookup.gameData);
        const unitPrice = Math.max(1, Math.round(basePrice * (allied ? 0.9 : 1.05)));
        const maxAffordable = shipWallet ? Math.floor(shipWallet.gold / unitPrice) : 0;
        take = Math.min(take, maxAffordable);
        if (take > 0 && shipWallet && inv.consume(ord.resourceId, take)) {
          const loaded = ship.addCargo(ord.resourceId, take);
          if (loaded < take) inv.add(ord.resourceId, take - loaded);
          if (loaded > 0) {
            const cost = loaded * unitPrice;
            shipWallet.gold = Math.max(0, shipWallet.gold - cost);
            if (whWallet) whWallet.gold += cost;
            transferred = true;
          }
        }
      } else if (!isForeign && take > 0 && inv.consume(ord.resourceId, take)) {
        const loaded = ship.addCargo(ord.resourceId, take);
        if (loaded < take) inv.add(ord.resourceId, take - loaded);
        if (loaded > 0) transferred = true;
      }

      if (stop.waitUntilFull && ship.getCargo(ord.resourceId) < ord.amount && ship.getFreeCargoSpace() > 0) {
        allSatisfied = false;
      }
    } else {
      const onBoard = ship.getCargo(ord.resourceId);
      if (onBoard <= 0) continue;
      let unloadAmt = Math.min(onBoard, ord.amount);
      const freeSpace = inv.getFree(ord.resourceId);
      if (Number.isFinite(freeSpace)) {
        unloadAmt = Math.min(unloadAmt, freeSpace);
      }

      if (isForeign && unloadAmt > 0) {
        const basePrice = getResourceTradeUnitPrice(ord.resourceId, lookup.gameData);
        const unitPrice = Math.max(1, Math.round(basePrice * (allied ? 1.15 : 0.95)));
        const maxBuyerCanPay = whWallet ? Math.floor(whWallet.gold / unitPrice) : unloadAmt;
        unloadAmt = Math.min(unloadAmt, maxBuyerCanPay);
        if (unloadAmt > 0) {
          const unloaded = ship.removeCargo(ord.resourceId, unloadAmt);
          if (unloaded > 0) {
            inv.add(ord.resourceId, unloaded);
            const revenue = unloaded * unitPrice;
            if (shipWallet) shipWallet.gold += revenue;
            if (whWallet) whWallet.gold = Math.max(0, whWallet.gold - revenue);
            transferred = true;
          }
        }
      } else if (!isForeign && unloadAmt > 0) {
        const unloaded = ship.removeCargo(ord.resourceId, unloadAmt);
        if (unloaded > 0) {
          inv.add(ord.resourceId, unloaded);
          transferred = true;
        }
      }

      if (stop.waitUntilFull && ship.getCargo(ord.resourceId) > 0 && inv.getFree(ord.resourceId) <= 0) {
        allSatisfied = false;
      }
    }
  }

  return { transferred, allSatisfied };
}

/**
 * Steps all player & AI ships (manual sailing + automated inter-island & foreign trade routes).
 * Returns `true` if any ship cargo, state, or warehouse inventory changed.
 */
export function stepShips(
  ships: ReadonlyMap<number, ShipEntity>,
  grid: WorldGrid,
  waterPathfinder: WaterPathfinder,
  lookup: WarehouseLookup,
): boolean {
  let changed = false;

  for (const ship of ships.values()) {
    if (ship.onExpedition) continue;
    if (ship.state === 'SAILING') {
      const moveRes = ship.advanceMovement(lookup.windAngleDeg, lookup.windStrength);
      if (moveRes === 'ARRIVED') {
        changed = true;
        if (ship.tradeRoute?.enabled && ship.tradeRoute.stops.length >= 2) {
          ship.state = 'TRADING';
          ship.tradeWaitTicks = TRADE_DOCK_WAIT_TICKS;
          ship.tradeWaitRetries = 0;
        }
      }
      continue;
    }

    if (!isHumanFaction(ship.ownerId) && !isAiFaction(ship.ownerId)) {
      continue;
    }

    if (ship.state === 'TRADING') {
      if (!ship.tradeRoute?.enabled || ship.tradeRoute.stops.length < 2) {
        ship.state = 'IDLE';
        ship.tradeWaitRetries = 0;
        changed = true;
        continue;
      }
      ship.tradeWaitTicks--;
      if (ship.tradeWaitTicks <= 0) {
        const stop = ship.tradeRoute.stops[ship.routeStopIndex];
        let stayWaiting = false;
        if (stop) {
          const wh = lookup.getWarehouseBuilding(stop.warehouseId);
          const inv = lookup.getWarehouseInventory(stop.warehouseId);
          if (wh && inv) {
            const res = executeStopOrders(ship, stop, wh, inv, lookup);
            if (res.transferred) changed = true;
            if (stop.waitUntilFull && !res.allSatisfied && ship.tradeWaitRetries < MAX_WAIT_UNTIL_FULL_RETRIES) {
              ship.tradeWaitRetries++;
              ship.tradeWaitTicks = WAIT_UNTIL_FULL_RETRY_TICKS;
              stayWaiting = true;
            }
          }
        }
        if (!stayWaiting) {
          ship.tradeWaitRetries = 0;
          ship.routeStopIndex = (ship.routeStopIndex + 1) % ship.tradeRoute.stops.length;
          ship.state = 'IDLE';
          changed = true;
        }
      }
      continue;
    }

    // IDLE: start next trade-route leg if configured
    if (ship.tradeRoute?.enabled && ship.tradeRoute.stops.length >= 2) {
      const stop = ship.tradeRoute.stops[ship.routeStopIndex];
      const wh = stop ? lookup.getWarehouseBuilding(stop.warehouseId) : undefined;
      if (!wh) {
        ship.tradeRoute.enabled = false;
        changed = true;
        continue;
      }
      const dock = findWarehouseDock(grid, waterPathfinder, wh);
      if (!dock) {
        ship.tradeRoute.enabled = false;
        changed = true;
        continue;
      }
      const sx = Math.round(ship.x);
      const sy = Math.round(ship.y);
      if (Math.abs(sx - dock[0]) <= 1 && Math.abs(sy - dock[1]) <= 1) {
        ship.state = 'TRADING';
        ship.tradeWaitTicks = TRADE_DOCK_WAIT_TICKS;
        ship.tradeWaitRetries = 0;
        changed = true;
      } else {
        const path = waterPathfinder.findPath(grid, sx, sy, dock[0], dock[1]);
        if (path && path.length > 1) {
          ship.setPath(path);
          changed = true;
        } else {
          ship.tradeRoute.enabled = false;
          changed = true;
        }
      }
    }
  }

  return changed;
}

export function findWarehouseDock(
  grid: WorldGrid,
  waterPathfinder: WaterPathfinder,
  wh: BuildingInstanceData,
): [number, number] | null {
  const cx = Math.floor(wh.x + wh.sizeX * 0.5);
  const cy = Math.floor(wh.y + wh.sizeY * 0.5);
  return waterPathfinder.findNearestDockTile(grid, cx, cy, 8);
}
