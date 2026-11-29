import { FACTIONS } from '../../shared/constants';
import type { BuildingInstanceData } from '../../shared/types';
import type { ShipEntity } from '../entities/ShipEntity';
import type { WaterPathfinder } from '../pathfinding/WaterPathfinder';
import type { WorldGrid } from '../world/Grid';
import type { SettlementInventory } from './Storage';

const TRADE_DOCK_WAIT_TICKS = 24;

export interface WarehouseLookup {
  getWarehouseBuilding(id: number): BuildingInstanceData | undefined;
  getWarehouseInventory(id: number): SettlementInventory | undefined;
}

/**
 * Steps all player ships (manual sailing + automated inter-island trade routes).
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
    if (ship.state === 'SAILING') {
      const moveRes = ship.advanceMovement();
      if (moveRes === 'ARRIVED') {
        changed = true;
        if (ship.tradeRoute?.enabled && ship.tradeRoute.stops.length >= 2) {
          ship.state = 'TRADING';
          ship.tradeWaitTicks = TRADE_DOCK_WAIT_TICKS;
        }
      }
      continue;
    }

    if (ship.ownerId !== FACTIONS.PLAYER && ship.ownerId !== FACTIONS.AI_OPPONENT) {
      continue;
    }

    if (ship.state === 'TRADING') {
      if (!ship.tradeRoute?.enabled || ship.tradeRoute.stops.length < 2) {
        ship.state = 'IDLE';
        changed = true;
        continue;
      }
      ship.tradeWaitTicks--;
      if (ship.tradeWaitTicks <= 0) {
        const stop = ship.tradeRoute.stops[ship.routeStopIndex];
        if (stop) {
          const inv = lookup.getWarehouseInventory(stop.warehouseId);
          if (inv) {
            if (stop.mode === 'load') {
              const avail = inv.get(stop.resourceId);
              const take = Math.min(avail, stop.amount);
              if (take > 0 && inv.consume(stop.resourceId, take)) {
                const loaded = ship.addCargo(stop.resourceId, take);
                if (loaded < take) inv.add(stop.resourceId, take - loaded);
              }
            } else {
              const unloaded = ship.removeCargo(stop.resourceId, stop.amount);
              if (unloaded > 0) inv.add(stop.resourceId, unloaded);
            }
          }
        }
        ship.routeStopIndex = (ship.routeStopIndex + 1) % ship.tradeRoute.stops.length;
        ship.state = 'IDLE';
        changed = true;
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
        changed = true;
      } else {
        const path = waterPathfinder.findPath(grid, sx, sy, dock[0], dock[1]);
        if (path && path.length > 1) {
          ship.setPath(path);
          changed = true;
        } else {
          ship.routeStopIndex = (ship.routeStopIndex + 1) % ship.tradeRoute.stops.length;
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
  return waterPathfinder.findNearestDockTile(grid, cx, cy, 5);
}
