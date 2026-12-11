import type {
  BuildingInstanceData,
  GameData,
  SaveGameSnapshot,
  SavedEconBuildingState,
  SavedShipState,
  WarehouseInfo,
} from '../../shared/types';
import type { AiOpponent } from '../ai/AiOpponent';
import type { CombatManager } from '../combat/CombatManager';
import type { DiplomacyManager } from '../diplomacy/DiplomacyManager';
import type { ScenarioEngine } from '../scenario/ScenarioEngine';
import { createEconomyBuilding, type EconomyBuilding } from '../economy/Production';
import type { CollectorManager } from '../economy/CollectorManager';
import type { DisasterManager } from '../economy/DisasterManager';
import { SettlementInventory, type PlayerWallet } from '../economy/Storage';
import type { GroundUnitEntity } from '../entities/GroundUnitEntity';
import { ShipEntity } from '../entities/ShipEntity';
import type { WorldGrid } from './Grid';

export interface SerializableWorldView {
  readonly mapId: string;
  readonly seed: number;
  readonly prngState: number;
  readonly tick: number;
  readonly paused: boolean;
  readonly activeIslandId: number;
  readonly nextInstanceId: number;
  readonly nextShipId: number;
  readonly wallet: PlayerWallet;
  readonly aiWallet: PlayerWallet;
  readonly grid: WorldGrid;
  readonly settledIslands: ReadonlySet<number>;
  readonly settlementOwners: ReadonlyMap<number, number>;
  readonly settlements: ReadonlyMap<number, SettlementInventory>;
  readonly warehouses: ReadonlyMap<number, WarehouseInfo>;
  readonly buildings: ReadonlyMap<number, BuildingInstanceData>;
  readonly econBuildings: ReadonlyMap<number, EconomyBuilding>;
  readonly collectors: CollectorManager;
  readonly ships: ReadonlyMap<number, ShipEntity>;
  readonly groundUnits?: ReadonlyMap<number, GroundUnitEntity>;
  readonly nextGroundUnitId?: number;
  readonly disasters: DisasterManager;
  readonly diplomacy: DiplomacyManager;
  readonly aiOpponent: AiOpponent;
  readonly aiOpponents?: ReadonlyArray<{ ai: AiOpponent; wallet: PlayerWallet }>;
  readonly combat: CombatManager;
  readonly scenario: ScenarioEngine;
  readonly questState?: import('../../shared/types').SavedQuestManagerState;
  readonly victoryState?: import('../../shared/types').SavedVictoryState;
  readonly unlockedTier?: number;
  readonly enforceTierUnlocks?: boolean;
  readonly difficulty?: import('../../shared/types').DifficultyLevel;
  readonly taxRate?: number;
  readonly upgradesLocked?: boolean;
  readonly armyStance?: import('../../shared/types').ArmyStance;
  readonly enableConstructionSites?: boolean;
  readonly enforceStorageLimits?: boolean;
  readonly enforceFertilities?: boolean;
  readonly enableFiniteDeposits?: boolean;
  readonly enableTreeRegrowth?: boolean;
  readonly matchSettings?: import('../../shared/types').MatchSettings;
  readonly fogOfWar?: import('../../shared/fogOfWar').FogOfWarSnapshot;
  readonly statsHistory?: readonly import('../../shared/types').StatsHistoryPoint[];
  readonly islandNames?: ReadonlyMap<number, string>;
  readonly humanPlayers?: readonly import('./PlayerState').SavedHumanPlayerState[];
  readonly upkeepTickCounter?: number;
  readonly wind?: import('../../shared/expansion').SavedWindState;
  readonly islandSpecializations?: ReadonlyMap<number, import('../../shared/expansion').IslandSpecializationId>;
  readonly expeditions?: import('../../shared/expansion').SavedExpeditionManagerState;
  readonly worldEvent?: import('../../shared/worldEvents').SavedWorldEventState;
}

export function buildSaveSnapshot(view: SerializableWorldView): SaveGameSnapshot {
  const settlements: Array<{ islandId: number; resources: Record<number, number> }> = [];
  for (const [islandId, inv] of view.settlements) {
    settlements.push({ islandId, resources: { ...inv.resources } });
  }

  const claimedTiles: Array<[number, number]> = [];
  const { width, height, minX, minY } = view.grid;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      if ((view.grid.settlementOwner[idx] ?? -1) > 0) {
        claimedTiles.push([minX + col, minY + row]);
      }
    }
  }

  const buildings: BuildingInstanceData[] = [];
  for (const b of view.buildings.values()) {
    buildings.push({ ...b });
  }

  const econStates: SavedEconBuildingState[] = [];
  for (const eb of view.econBuildings.values()) {
    econStates.push({
      id: eb.instance.id,
      progressTicks: eb.progressTicks,
      totalTicks: eb.totalTicks,
      producing: eb.producing,
      activeLineIndex: eb.activeLineIndex,
      storage: eb.storage.toSnapshot(),
      happiness: eb.happiness,
      inhabitants: eb.inhabitants,
      foodTicksLeft: eb.foodTicksLeft,
      needTicksLeft: { ...eb.needTicksLeft },
      communitySatisfied: eb.communitySatisfied,
      taxTicks: eb.taxTicks,
      onFire: eb.onFire,
      fireTicksRemaining: eb.fireTicksRemaining,
      diseaseTicksRemaining: eb.diseaseTicksRemaining,
      ...(eb.repairing
        ? {
            repairing: true,
            repairTicksLeft: eb.repairTicksLeft,
            repairTotalTicks: eb.repairTotalTicks,
            repairStartHp: eb.repairStartHp,
          }
        : {}),
      ...(eb.paused ? { paused: true } : {}),
      ...(eb.underConstruction
        ? {
            underConstruction: true,
            buildTicksLeft: eb.buildTicksLeft,
            buildTotalTicks: eb.buildTotalTicks,
          }
        : {}),
      ...(eb.depositMax !== undefined
        ? { depositRemaining: eb.depositRemaining ?? 0, depositMax: eb.depositMax }
        : {}),
      ...(eb.woodRemaining !== undefined ? { woodRemaining: eb.woodRemaining } : {}),
      ...(eb.regrowTicksLeft !== undefined && eb.regrowTicksLeft > 0
        ? { regrowTicksLeft: eb.regrowTicksLeft }
        : {}),
    });
  }

  const ships: SavedShipState[] = [];
  for (const ship of view.ships.values()) {
    ships.push(ship.toSavedState());
  }

  const settlementOwners: Array<{ islandId: number; ownerId: number }> = [];
  for (const [islandId, ownerId] of view.settlementOwners) {
    settlementOwners.push({ islandId, ownerId });
  }

  const aiStates = view.aiOpponents
    ? view.aiOpponents.map((entry) => entry.ai.exportState(entry.wallet.gold))
    : [view.aiOpponent.exportState(view.aiWallet.gold)];

  return {
    version: 1,
    mapId: view.mapId,
    seed: view.seed,
    prngState: view.prngState,
    tick: view.tick,
    paused: view.paused,
    activeIslandId: view.activeIslandId,
    nextInstanceId: view.nextInstanceId,
    nextShipId: view.nextShipId,
    nextCollectorId: view.collectors.nextUnitId,
    walletGold: view.wallet.gold,
    settledIslands: [...view.settledIslands],
    settlements,
    settlementOwners,
    warehouses: [...view.warehouses.values()].map((w) => ({
      ...w,
      ...(w.tradeOffers ? { tradeOffers: Object.fromEntries(Object.entries(w.tradeOffers).map(([k, v]) => [k, { ...v }])) } : {}),
    })),
    claimedTiles,
    buildings,
    econStates,
    collectors: view.collectors.exportSavedStates(),
    ships,
    disasterCheckCounter: view.disasters.checkCounter,
    plagueCheckCounter: view.disasters.plagueCheckCounter,
    diplomacy: view.diplomacy.exportState(),
    aiState: view.aiOpponent.exportState(view.aiWallet.gold),
    aiStates,
    projectiles: view.combat.exportProjectiles(),
    flotsam: view.combat.exportFlotsam(),
    towerCooldowns: view.combat.exportTowerCooldowns(),
    nextProjectileId: view.combat.nextProjectileId,
    nextFlotsamId: view.combat.nextFlotsamId,
    ...(view.groundUnits
      ? {
          groundUnits: [...view.groundUnits.values()].map((u) => u.toSavedState()),
          nextGroundUnitId: view.nextGroundUnitId ?? 200_000,
        }
      : {}),
    scenarioState: view.scenario.exportState(),
    ...(view.questState ? { questState: view.questState } : {}),
    ...(view.victoryState ? { victoryState: view.victoryState } : {}),
    ...(view.unlockedTier !== undefined ? { unlockedTier: view.unlockedTier } : {}),
    ...(view.enforceTierUnlocks !== undefined ? { enforceTierUnlocks: view.enforceTierUnlocks } : {}),
    ...(view.difficulty !== undefined ? { difficulty: view.difficulty } : {}),
    ...(view.taxRate !== undefined ? { taxRate: view.taxRate } : {}),
    ...(view.upgradesLocked !== undefined ? { upgradesLocked: view.upgradesLocked } : {}),
    ...(view.armyStance !== undefined ? { armyStance: view.armyStance } : {}),
    ...(view.enableConstructionSites !== undefined ? { enableConstructionSites: view.enableConstructionSites } : {}),
    ...(view.enforceStorageLimits !== undefined ? { enforceStorageLimits: view.enforceStorageLimits } : {}),
    ...(view.enforceFertilities !== undefined ? { enforceFertilities: view.enforceFertilities } : {}),
    ...(view.enableFiniteDeposits !== undefined ? { enableFiniteDeposits: view.enableFiniteDeposits } : {}),
    ...(view.enableTreeRegrowth !== undefined ? { enableTreeRegrowth: view.enableTreeRegrowth } : {}),
    ...(view.matchSettings ? { matchSettings: { ...view.matchSettings } } : {}),
    ...(view.fogOfWar ? { fogOfWar: { enabled: view.fogOfWar.enabled, exploredCells: [...view.fogOfWar.exploredCells] } } : {}),
    ...(view.statsHistory && view.statsHistory.length > 0
      ? { statsHistory: view.statsHistory.map((p) => ({ ...p })) }
      : {}),
    ...(view.islandNames && view.islandNames.size > 0
      ? { islandNames: Object.fromEntries(view.islandNames.entries()) }
      : {}),
    ...(view.humanPlayers && view.humanPlayers.length > 0
      ? { humanPlayers: view.humanPlayers.map((p) => ({ ...p })) }
      : {}),
    ...(view.upkeepTickCounter !== undefined ? { upkeepTickCounter: view.upkeepTickCounter } : {}),
    ...(view.wind ? { wind: { ...view.wind } } : {}),
    ...(view.islandSpecializations && view.islandSpecializations.size > 0
      ? { islandSpecializations: Object.fromEntries(view.islandSpecializations.entries()) }
      : {}),
    ...(view.expeditions ? { expeditions: view.expeditions } : {}),
    ...(view.worldEvent ? { worldEvent: { ...view.worldEvent } } : {}),
  };
}

export function restoreSavedEconBuildings(
  snapshot: SaveGameSnapshot,
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  econBuildings: Map<number, EconomyBuilding>,
  gameData: GameData,
): void {
  econBuildings.clear();
  const stateById = new Map<number, SavedEconBuildingState>();
  for (let i = 0; i < snapshot.econStates.length; i++) {
    const st = snapshot.econStates[i];
    if (st) stateById.set(st.id, st);
  }

  for (const inst of buildings.values()) {
    const saved = stateById.get(inst.id);
    if (!saved) continue;
    const def = gameData.buildings[inst.buildingId];
    if (!def) continue;
    const eb = createEconomyBuilding(inst, def, gameData);
    eb.progressTicks = saved.progressTicks;
    eb.totalTicks = saved.totalTicks;
    eb.producing = saved.producing;
    eb.activeLineIndex = saved.activeLineIndex;
    eb.storage.restoreSnapshot(saved.storage);
    eb.happiness = saved.happiness;
    eb.inhabitants = saved.inhabitants;
    eb.foodTicksLeft = saved.foodTicksLeft;
    for (const [k, v] of Object.entries(saved.needTicksLeft)) {
      const id = Number.parseInt(k, 10);
      if (Number.isFinite(id) && v > 0) eb.needTicksLeft[id] = v;
    }
    eb.communitySatisfied = saved.communitySatisfied;
    eb.taxTicks = saved.taxTicks;
    eb.onFire = saved.onFire;
    eb.fireTicksRemaining = saved.fireTicksRemaining;
    eb.diseaseTicksRemaining = saved.diseaseTicksRemaining;
    eb.repairing = saved.repairing ?? false;
    eb.repairTicksLeft = saved.repairTicksLeft ?? 0;
    eb.repairTotalTicks = saved.repairTotalTicks ?? 0;
    eb.repairStartHp = saved.repairStartHp ?? inst.hp ?? inst.maxHp ?? 0;
    eb.paused = saved.paused ?? false;
    eb.underConstruction = saved.underConstruction ?? false;
    eb.buildTicksLeft = saved.buildTicksLeft ?? 0;
    eb.buildTotalTicks = saved.buildTotalTicks ?? 0;
    if (saved.depositMax !== undefined) {
      eb.depositMax = saved.depositMax;
      eb.depositRemaining = saved.depositRemaining ?? 0;
    }
    if (saved.woodRemaining !== undefined) {
      eb.woodRemaining = saved.woodRemaining;
    }
    if (saved.regrowTicksLeft !== undefined) {
      eb.regrowTicksLeft = saved.regrowTicksLeft;
      inst.regrowing = saved.regrowTicksLeft > 0;
    }
    econBuildings.set(inst.id, eb);
  }
}

export function restoreSavedShips(snapshot: SaveGameSnapshot, ships: Map<number, ShipEntity>): void {
  ships.clear();
  for (let i = 0; i < snapshot.ships.length; i++) {
    const s = snapshot.ships[i];
    if (!s) continue;
    ships.set(s.id, ShipEntity.fromSavedState(s));
  }
}
