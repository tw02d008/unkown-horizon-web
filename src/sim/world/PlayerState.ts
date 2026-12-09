import { FACTIONS, FACTION_COLORS, TIER } from '../../shared/constants';
import { FogOfWarGrid, type FogOfWarSnapshot } from '../../shared/fogOfWar';
import type {
  ArmyStance,
  EconomyStats,
  MapData,
  StatsHistoryPoint,
} from '../../shared/types';
import type { PlayerWallet } from '../economy/Storage';

export interface SavedHumanPlayerState {
  readonly factionId: number;
  readonly name: string;
  readonly color: string;
  readonly gold: number;
  readonly activeIslandId: number;
  readonly unlockedTier: number;
  readonly taxRate: number;
  readonly upgradesLocked: boolean;
  readonly armyStance: ArmyStance;
  readonly piratesSunk: number;
  readonly islandsConquered: number;
  readonly hadWarehouse: boolean;
  readonly upkeepTickCounter: number;
  readonly aiTakeover?: boolean;
  readonly fogOfWar?: FogOfWarSnapshot;
  readonly statsHistory?: StatsHistoryPoint[];
}

export interface HumanPlayerInit {
  readonly factionId: number;
  readonly name: string;
  readonly color?: string;
  readonly aiTakeover?: boolean;
}

export class HumanPlayerState {
  readonly factionId: number;
  name: string;
  color: string;
  readonly wallet: PlayerWallet;
  readonly fog: FogOfWarGrid;
  readonly pendingFogReveals: number[] = [];
  readonly statsHistory: StatsHistoryPoint[] = [];
  activeIslandId = 0;
  unlockedTier: number = TIER.SAILORS;
  taxRate = 1.0;
  upgradesLocked = false;
  armyStance: ArmyStance = 'defend';
  piratesSunk = 0;
  islandsConquered = 0;
  hadWarehouse = false;
  upkeepTickCounter = 0;
  lastBankruptWarnTick = -10000;
  aiTakeover = false;
  cachedEconomyStats: EconomyStats = {
    incomePerMin: 0,
    upkeepPerMin: 0,
    netBalancePerMin: 0,
    buildingCount: 0,
    activeProducers: 0,
    bottlenecks: [],
  };

  constructor(
    init: HumanPlayerInit,
    bounds: MapData['bounds'],
    fogEnabled: boolean,
    initialGold: number,
  ) {
    this.factionId = init.factionId;
    this.name = init.name;
    this.color = init.color ?? FACTION_COLORS[init.factionId]?.hex ?? '#60a5fa';
    this.aiTakeover = Boolean(init.aiTakeover);
    this.wallet = { gold: initialGold };
    this.fog = new FogOfWarGrid(bounds, fogEnabled);
  }

  exportState(): SavedHumanPlayerState {
    return {
      factionId: this.factionId,
      name: this.name,
      color: this.color,
      gold: this.wallet.gold,
      activeIslandId: this.activeIslandId,
      unlockedTier: this.unlockedTier,
      taxRate: this.taxRate,
      upgradesLocked: this.upgradesLocked,
      armyStance: this.armyStance,
      piratesSunk: this.piratesSunk,
      islandsConquered: this.islandsConquered,
      hadWarehouse: this.hadWarehouse,
      upkeepTickCounter: this.upkeepTickCounter,
      ...(this.aiTakeover ? { aiTakeover: true } : {}),
      fogOfWar: this.fog.exportSnapshot(),
      ...(this.statsHistory.length > 0
        ? { statsHistory: this.statsHistory.map((p) => ({ ...p })) }
        : {}),
    };
  }

  restoreState(saved: SavedHumanPlayerState): void {
    this.name = saved.name;
    this.color = saved.color || this.color;
    this.wallet.gold = saved.gold;
    this.activeIslandId = saved.activeIslandId;
    this.unlockedTier = saved.unlockedTier;
    this.taxRate = saved.taxRate;
    this.upgradesLocked = saved.upgradesLocked;
    this.armyStance = saved.armyStance;
    this.piratesSunk = saved.piratesSunk;
    this.islandsConquered = saved.islandsConquered;
    this.hadWarehouse = saved.hadWarehouse;
    this.upkeepTickCounter = saved.upkeepTickCounter;
    this.aiTakeover = Boolean(saved.aiTakeover);
    if (saved.fogOfWar) {
      if (saved.fogOfWar.enabled && this.fog.enabled) {
        this.fog.cells.fill(0);
        this.fog.applyRevealedIndices(saved.fogOfWar.exploredCells);
      } else if (!saved.fogOfWar.enabled && this.fog.enabled) {
        this.fog.cells.fill(1);
      }
    }
    if (saved.statsHistory && saved.statsHistory.length > 0) {
      this.statsHistory.splice(0, this.statsHistory.length, ...saved.statsHistory.map((p) => ({ ...p })));
    }
  }
}

export function createDefaultSingleplayerInit(): HumanPlayerInit[] {
  return [{ factionId: FACTIONS.PLAYER, name: 'Spieler', color: FACTION_COLORS[FACTIONS.PLAYER]!.hex }];
}
