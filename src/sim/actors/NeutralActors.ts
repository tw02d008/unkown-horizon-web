import { FACTIONS, isHumanFaction, RES, UNITS } from '../../shared/constants';
import { getGermanResourceName } from '../../shared/deNames';
import type { BuildingInstanceData, GameData, MapData, WarehouseInfo } from '../../shared/types';
import type { SeededPRNG } from '../core/SeededPRNG';
import type { DiplomacyManager } from '../diplomacy/DiplomacyManager';
import type { PlayerWallet, SettlementInventory } from '../economy/Storage';
import { findWarehouseDock } from '../economy/TradeRoute';
import { ShipEntity } from '../entities/ShipEntity';
import type { WaterPathfinder } from '../pathfinding/WaterPathfinder';
import type { WorldGrid } from '../world/Grid';

const TRADER_BUY_SELL_GOODS: readonly number[] = [
  RES.BOARDS,
  RES.FOOD,
  RES.TOOLS,
  RES.BRICKS,
  RES.TEXTILE,
  RES.SALT,
  RES.LIQUOR,
];

const RESTOCK_TARGETS: ReadonlyArray<[number, number]> = [
  [RES.BOARDS, 18],
  [RES.FOOD, 18],
  [RES.TOOLS, 12],
  [RES.BRICKS, 12],
  [RES.TEXTILE, 10],
  [RES.SALT, 8],
  [RES.LIQUOR, 6],
  [RES.MEDICAL_HERBS, 6],
  [RES.TOBACCO_PRODUCTS, 6],
  [RES.SWORD, 4],
];

const TRADER_DOCK_WAIT_TICKS = 24;
const PIRATE_RAID_COOLDOWN_TICKS = 480;

export interface NeutralActorContext {
  tick: number;
  grid: WorldGrid;
  gameData: GameData;
  waterPathfinder: WaterPathfinder;
  ships: ReadonlyMap<number, ShipEntity>;
  warehouses: ReadonlyMap<number, WarehouseInfo>;
  buildings: ReadonlyMap<number, BuildingInstanceData>;
  settlements: ReadonlyMap<number, SettlementInventory>;
  diplomacy: DiplomacyManager;
  prng: SeededPRNG;
  getWallet: (ownerId: number) => PlayerWallet | undefined;
}

function buildPerimeterWaypoints(
  grid: WorldGrid,
  waterPathfinder: WaterPathfinder,
  mapData: MapData,
): Array<[number, number]> {
  const { minX, maxX, minY, maxY } = mapData.bounds;
  const cx = Math.floor((minX + maxX) * 0.5);
  const cy = Math.floor((minY + maxY) * 0.5);
  const anchors: Array<[number, number]> = [
    [minX - 4, minY - 4],
    [maxX + 4, minY - 4],
    [maxX + 4, maxY + 4],
    [minX - 4, maxY + 4],
    [cx, minY - 5],
    [maxX + 5, cy],
  ];
  const out: Array<[number, number]> = [];
  for (let i = 0; i < anchors.length; i++) {
    const pt = anchors[i];
    if (!pt) continue;
    const tile = waterPathfinder.findNearestDockTile(grid, pt[0], pt[1], 10);
    if (tile) out.push(tile);
  }
  return out;
}

export function spawnNeutralActors(
  mapData: MapData,
  grid: WorldGrid,
  waterPathfinder: WaterPathfinder,
  allocateShipId: () => number,
  ships: Map<number, ShipEntity>,
  enablePirates = true,
): void {
  const ring = buildPerimeterWaypoints(grid, waterPathfinder, mapData);
  if (ring.length === 0) return;

  const traderStart = ring[0];
  if (traderStart) {
    const trader = new ShipEntity(
      allocateShipId(),
      'Freihändler Fortuna',
      traderStart[0],
      traderStart[1],
      FACTIONS.FREE_TRADER,
      UNITS.TRADER_SHIP,
    );
    trader.patrolWaypoints = ring.map((w) => [w[0], w[1]]);
    trader.patrolIndex = ring.length > 1 ? 1 : 0;
    for (const [resId, amt] of RESTOCK_TARGETS) trader.addCargo(resId, amt);
    ships.set(trader.id, trader);
  }

  const pirateStart = ring[Math.min(2, ring.length - 1)];
  if (enablePirates && pirateStart) {
    const pirate = new ShipEntity(
      allocateShipId(),
      'Korsar Krake',
      pirateStart[0],
      pirateStart[1],
      FACTIONS.PIRATES,
      UNITS.PIRATE_SHIP,
    );
    pirate.patrolWaypoints = [...ring].reverse().map((w) => [w[0], w[1]]);
    pirate.patrolIndex = ring.length > 1 ? 1 : 0;
    ships.set(pirate.id, pirate);
  }
}

function trySellFromSettlement(
  trader: ShipEntity,
  inv: SettlementInventory,
  resId: number,
  maxQty: number,
  stance: string,
  ctx: NeutralActorContext,
): string {
  if (maxQty <= 0) return '';
  const baseVal = ctx.gameData.resources[resId]?.value ?? 5;
  const price = Math.max(1, Math.round(baseVal * (stance === 'alliance' ? 1.25 : 1.1)));
  if (!inv.consume(resId, maxQty)) return '';
  const loaded = trader.addCargo(resId, maxQty);
  if (loaded < maxQty) inv.add(resId, maxQty - loaded);
  if (loaded <= 0) return '';
  const earn = loaded * price;
  inv.add(RES.GOLD, earn);
  const rName = getGermanResourceName(resId, ctx.gameData);
  return `kauft ${loaded}× ${rName} (+${earn} G)`;
}

function tryBuyForSettlement(
  trader: ShipEntity,
  inv: SettlementInventory,
  resId: number,
  maxWant: number,
  discountFactor: number,
  ctx: NeutralActorContext,
): string {
  if (maxWant <= 0) return '';
  const carried = trader.cargo.get(resId) ?? 0;
  if (carried <= 0) return '';
  const baseVal = ctx.gameData.resources[resId]?.value ?? 5;
  const unitPrice = Math.max(1, Math.round(baseVal * 1.2 * discountFactor));
  const maxAffordable = Math.floor(inv.get(RES.GOLD) / unitPrice);
  const qty = Math.min(maxWant, carried, maxAffordable);
  if (qty <= 0 || !inv.consume(RES.GOLD, qty * unitPrice)) return '';
  const unloaded = trader.removeCargo(resId, qty);
  inv.add(resId, unloaded);
  const rName = getGermanResourceName(resId, ctx.gameData);
  return `liefert ${unloaded}× ${rName} (-${unloaded * unitPrice} G)`;
}

function executeTraderDockDeal(
  trader: ShipEntity,
  wh: WarehouseInfo,
  ctx: NeutralActorContext,
): boolean {
  const inv = ctx.settlements.get(wh.islandId);
  if (!inv) return false;
  if (!ctx.diplomacy.canTrade(FACTIONS.FREE_TRADER, wh.ownerId)) return false;

  const stance = ctx.diplomacy.getStance(wh.ownerId, FACTIONS.FREE_TRADER);
  const discountFactor = stance === 'alliance' ? 0.9 : stance === 'trade' ? 1.0 : 1.15;
  const offers = wh.tradeOffers;
  const summaries: string[] = [];

  // 1. Honor explicit Kontor sell offers first (sell stock above offer.limit)
  if (offers) {
    for (const [k, offer] of Object.entries(offers)) {
      if (!offer || offer.mode !== 'sell') continue;
      const resId = Number.parseInt(k, 10);
      const stock = inv.get(resId);
      if (!Number.isFinite(resId) || stock <= offer.limit) continue;
      const msg = trySellFromSettlement(trader, inv, resId, Math.min(8, stock - offer.limit), stance, ctx);
      if (msg) summaries.push(msg);
    }

    // 2. Honor explicit Kontor buy offers (buy up to offer.limit)
    for (const [k, offer] of Object.entries(offers)) {
      if (!offer || offer.mode !== 'buy') continue;
      const resId = Number.parseInt(k, 10);
      const stock = inv.get(resId);
      if (!Number.isFinite(resId) || stock >= offer.limit) continue;
      const msg = tryBuyForSettlement(trader, inv, resId, Math.min(8, offer.limit - stock), discountFactor, ctx);
      if (msg) summaries.push(msg);
    }
  }

  // 3. Fallback auto-surplus sales for goods without explicit offer
  if (summaries.length === 0) {
    for (let i = 0; i < TRADER_BUY_SELL_GOODS.length; i++) {
      const resId = TRADER_BUY_SELL_GOODS[i];
      if (resId === undefined || offers?.[resId]) continue;
      const stock = inv.get(resId);
      if (stock <= 18) continue;
      const msg = trySellFromSettlement(trader, inv, resId, Math.min(6, stock - 16), stance, ctx);
      if (msg) {
        summaries.push(msg);
        break;
      }
    }
  }

  // 4. Fallback auto-restock for scarce essential goods (<= 2) without explicit offer
  for (let i = 0; i < RESTOCK_TARGETS.length; i++) {
    const entry = RESTOCK_TARGETS[i];
    if (!entry) continue;
    const resId = entry[0];
    if (offers?.[resId] || inv.get(resId) > 2) continue;
    const msg = tryBuyForSettlement(trader, inv, resId, 4, discountFactor, ctx);
    if (msg) {
      summaries.push(msg);
      break;
    }
  }

  if (summaries.length > 0) {
    ctx.diplomacy.adjustReputation(wh.ownerId, FACTIONS.FREE_TRADER, 1);
    if (isHumanFaction(wh.ownerId)) {
      ctx.diplomacy.pushEvent(ctx.tick, `Freihändler an ${wh.name}: ${summaries.join(', ')}`);
    }
    return true;
  }
  return false;
}

function stepFreeTrader(trader: ShipEntity, ctx: NeutralActorContext): boolean {
  if (trader.state === 'SAILING') return false;

  if (trader.tradeWaitTicks > 0) {
    trader.tradeWaitTicks--;
    return false;
  }

  // Collect visitable warehouses (non-war)
  const targets: WarehouseInfo[] = [];
  for (const wh of ctx.warehouses.values()) {
    if (ctx.diplomacy.canTrade(FACTIONS.FREE_TRADER, wh.ownerId)) {
      targets.push(wh);
    }
  }

  // If currently near a visitable warehouse, execute dock trade once and move to next leg
  const sx = Math.round(trader.x);
  const sy = Math.round(trader.y);
  for (let i = 0; i < targets.length; i++) {
    const wh = targets[i];
    if (!wh) continue;
    const whBuilding = ctx.buildings.get(wh.id);
    if (!whBuilding) continue;
    if (Math.hypot(sx - wh.x, sy - wh.y) <= 5 && trader.routeStopIndex === wh.id) {
      const dealt = executeTraderDockDeal(trader, wh, ctx);
      trader.routeStopIndex = -wh.id; // mark finished at this warehouse so we depart
      trader.tradeWaitTicks = TRADER_DOCK_WAIT_TICKS;
      return dealt;
    }
  }

  // Restock supplies if visiting an ocean patrol waypoint
  if (trader.routeStopIndex <= 0) {
    for (const [resId, cap] of RESTOCK_TARGETS) {
      const cur = trader.cargo.get(resId) ?? 0;
      if (cur < cap) trader.addCargo(resId, cap - cur);
    }
  }

  // Pick next destination: cycle warehouses, alternating with an ocean leg if <= 1 warehouse
  if (targets.length > 0 && trader.routeStopIndex >= 0) {
    const nextWh = targets[trader.patrolIndex % targets.length];
    trader.patrolIndex = (trader.patrolIndex + 1) % targets.length;
    if (nextWh) {
      const whB = ctx.buildings.get(nextWh.id);
      const dock = whB ? findWarehouseDock(ctx.grid, ctx.waterPathfinder, whB) : null;
      if (dock) {
        const path = ctx.waterPathfinder.findPath(ctx.grid, sx, sy, dock[0], dock[1]);
        if (path && path.length > 1) {
          trader.routeStopIndex = nextWh.id;
          trader.setPath(path);
          return true;
        }
      }
    }
  }

  // Sail to ocean patrol waypoint (either between single-warehouse visits or idle map patrol)
  if (trader.patrolWaypoints.length > 0) {
    const wp = trader.patrolWaypoints[ctx.prng.nextInt(0, trader.patrolWaypoints.length - 1)];
    if (wp) {
      const path = ctx.waterPathfinder.findPath(ctx.grid, sx, sy, wp[0], wp[1]);
      if (path && path.length > 1) {
        trader.routeStopIndex = 0; // next stop can pick a warehouse again
        trader.setPath(path);
        return true;
      }
    }
  }
  trader.tradeWaitTicks = 32;
  return false;
}

function stepPirateShip(pirate: ShipEntity, ctx: NeutralActorContext): boolean {
  let changed = false;
  if (pirate.raidCooldown > 0) {
    pirate.raidCooldown--;
  } else {
    // Check nearby hostile ships or warehouses (if at war)
    for (const target of ctx.ships.values()) {
      if (target.id === pirate.id || target.ownerId === FACTIONS.PIRATES || target.ownerId === FACTIONS.FREE_TRADER) {
        continue;
      }
      if (!ctx.diplomacy.areEnemies(FACTIONS.PIRATES, target.ownerId)) continue;
      if (Math.hypot(target.x - pirate.x, target.y - pirate.y) <= 5) {
        const wallet = ctx.getWallet(target.ownerId);
        const stolenGold = wallet ? Math.min(75, wallet.gold) : 0;
        if (wallet && stolenGold > 0) wallet.gold -= stolenGold;
        pirate.raidCooldown = PIRATE_RAID_COOLDOWN_TICKS;
        if (stolenGold > 0) {
          ctx.diplomacy.pushEvent(
            ctx.tick,
            `${pirate.name} kapert Tribut von ${target.name} (-${stolenGold} G)!`,
          );
          changed = true;
        }
        break;
      }
    }
  }

  if (pirate.state === 'IDLE' && pirate.patrolWaypoints.length > 0) {
    const sx = Math.round(pirate.x);
    const sy = Math.round(pirate.y);
    const wp = pirate.patrolWaypoints[pirate.patrolIndex % pirate.patrolWaypoints.length];
    pirate.patrolIndex = (pirate.patrolIndex + 1) % pirate.patrolWaypoints.length;
    if (wp) {
      const path = ctx.waterPathfinder.findPath(ctx.grid, sx, sy, wp[0], wp[1]);
      if (path && path.length > 1) {
        pirate.setPath(path);
        changed = true;
      }
    }
  }

  return changed;
}

/**
 * Steps Free Trader routes/dynamic pricing and Pirate ocean patrols/raiding.
 */
export function stepNeutralActors(ctx: NeutralActorContext): boolean {
  let changed = false;
  for (const ship of ctx.ships.values()) {
    if (ship.ownerId === FACTIONS.FREE_TRADER) {
      if (stepFreeTrader(ship, ctx)) changed = true;
    } else if (ship.ownerId === FACTIONS.PIRATES) {
      if (stepPirateShip(ship, ctx)) changed = true;
    }
  }
  return changed;
}
