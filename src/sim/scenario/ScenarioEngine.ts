import { BUILDINGS, FACTIONS } from '../../shared/constants';
import type {
  BuildingInstanceData,
  EconomyStats,
  SavedScenarioState,
  ScenarioConditionDef,
  ScenarioDef,
  ScenarioProgressView,
} from '../../shared/types';
import type { RoadPathfinder } from '../pathfinding/AStar';
import type { WorldGrid } from '../world/Grid';
import type { EconomyBuilding } from '../economy/Production';
import type { SettlementInventory } from '../economy/Storage';

export interface ScenarioEvalContext {
  tick: number;
  grid: WorldGrid;
  pathfinder: RoadPathfinder;
  buildings: ReadonlyMap<number, BuildingInstanceData>;
  econBuildings: ReadonlyMap<number, EconomyBuilding>;
  settlements: ReadonlyMap<number, SettlementInventory>;
  settlementOwners: ReadonlyMap<number, number>;
  stats: EconomyStats;
  piratesSunk?: number;
  gold?: number;
}

/**
 * Deterministic event-trigger engine evaluating converted Unknown Horizons
 * campaign and tutorial scenarios inside the simulation worker.
 */
export class ScenarioEngine {
  private scenario: ScenarioDef | null = null;
  private status: 'freeplay' | 'active' | 'won' | 'lost' = 'freeplay';
  private readonly vars: Record<string, number> = {};
  private readonly firedEventIds = new Set<string>();
  private readonly entries: Array<{ tick: number; headline: string; message: string; task: string }> = [];
  private currentHeadline = 'Freies Spiel';
  private currentTask = 'Errichte eine florierende Siedlung nach eigenen Zielen.';

  setScenario(scenario: ScenarioDef | null, ctx?: ScenarioEvalContext): void {
    this.scenario = scenario;
    for (const k of Object.keys(this.vars)) delete this.vars[k];
    this.firedEventIds.clear();
    this.entries.length = 0;

    if (!scenario) {
      this.status = 'freeplay';
      this.currentHeadline = 'Freies Spiel';
      this.currentTask = 'Errichte eine florierende Siedlung nach eigenen Zielen.';
      return;
    }

    this.status = 'active';
    this.currentHeadline = scenario.name;
    this.currentTask = scenario.description || 'Starte mit dem ersten Meilenstein.';
    if (ctx) this.evaluate(ctx);
  }

  getView(): ScenarioProgressView {
    return {
      scenarioId: this.scenario?.id ?? 'freeplay',
      scenarioName: this.scenario?.name ?? 'Freies Spiel',
      status: this.status,
      currentHeadline: this.currentHeadline,
      currentTask: this.currentTask,
      logEntries: [...this.entries],
    };
  }

  exportState(): SavedScenarioState {
    return {
      scenarioId: this.scenario?.id ?? 'freeplay',
      scenarioName: this.scenario?.name ?? 'Freies Spiel',
      status: this.status,
      vars: { ...this.vars },
      firedEventIds: [...this.firedEventIds],
      entries: this.entries.map((e) => ({ ...e })),
      currentHeadline: this.currentHeadline,
      currentTask: this.currentTask,
    };
  }

  restoreState(saved?: SavedScenarioState, scenarioDef?: ScenarioDef | null): void {
    this.scenario = scenarioDef ?? null;
    for (const k of Object.keys(this.vars)) delete this.vars[k];
    this.firedEventIds.clear();
    this.entries.length = 0;

    if (!saved) {
      this.status = this.scenario ? 'active' : 'freeplay';
      return;
    }
    this.status = saved.status;
    Object.assign(this.vars, saved.vars);
    for (const id of saved.firedEventIds) this.firedEventIds.add(id);
    for (const e of saved.entries) this.entries.push({ ...e });
    this.currentHeadline = saved.currentHeadline;
    this.currentTask = saved.currentTask;
  }

  /** Evaluates pending scenario events. Returns newly triggered logbook/end state cue keys if any. */
  evaluate(ctx: ScenarioEvalContext): 'none' | 'progress' | 'win' | 'lose' {
    if (!this.scenario || this.status !== 'active') return 'none';

    let outcome: 'none' | 'progress' | 'win' | 'lose' = 'none';
    let progressed = true;
    let passes = 0;

    while (progressed && passes < 8 && this.status === 'active') {
      progressed = false;
      passes++;

      for (let i = 0; i < this.scenario.events.length; i++) {
        const ev = this.scenario.events[i];
        if (!ev || this.firedEventIds.has(ev.id)) continue;
        if (!this.allConditionsMet(ev.conditions, ctx)) continue;

        this.firedEventIds.add(ev.id);
        progressed = true;

        for (let a = 0; a < ev.actions.length; a++) {
          const act = ev.actions[a];
          if (!act) continue;
          if (act.type === 'set_var' && act.varName !== undefined) {
            this.vars[act.varName] = act.varValue ?? 0;
          } else if (act.type === 'logbook' && act.page) {
            this.currentHeadline = act.page.headline;
            this.currentTask = act.page.task || act.page.message || act.page.headline;
            this.entries.push({
              tick: ctx.tick,
              headline: act.page.headline,
              message: act.page.message,
              task: act.page.task,
            });
            if (outcome === 'none') outcome = 'progress';
          } else if (act.type === 'win') {
            this.status = 'won';
            outcome = 'win';
          } else if (act.type === 'lose') {
            this.status = 'lost';
            outcome = 'lose';
          }
        }
      }
    }

    return outcome;
  }

  private allConditionsMet(conditions: readonly ScenarioConditionDef[], ctx: ScenarioEvalContext): boolean {
    for (let i = 0; i < conditions.length; i++) {
      const cond = conditions[i];
      if (!cond || !this.checkCondition(cond, ctx)) return false;
    }
    return true;
  }

  private checkCondition(cond: ScenarioConditionDef, ctx: ScenarioEvalContext): boolean {
    const args = cond.arguments;
    switch (cond.type) {
      case 'game_started':
        return true;

      case 'settlements_num_greater': {
        let count = 0;
        for (const owner of ctx.settlementOwners.values()) {
          if (owner === FACTIONS.PLAYER) count++;
        }
        return count > Number(args[0] ?? 0);
      }

      case 'building_num_of_type_greater': {
        const targetType = Number(args[0] ?? 0);
        const minCount = Number(args[1] ?? 0);
        let count = 0;
        for (const b of ctx.buildings.values()) {
          if (b.ownerId === FACTIONS.PLAYER && b.buildingId === targetType) count++;
        }
        return count > minCount;
      }

      case 'buildings_connected_to_building_gt': {
        const typeA = Number(args[0] ?? 0);
        const typeB = Number(args[1] ?? 0);
        const minCount = Number(args[2] ?? 0);
        let count = 0;
        for (const a of ctx.buildings.values()) {
          if (a.ownerId !== FACTIONS.PLAYER || a.buildingId !== typeA) continue;
          if (this.isBuildingConnectedToType(a, typeB, ctx)) count++;
        }
        return count > minCount;
      }

      case 'settlement_res_stored_greater': {
        const resId = Number(args[0] ?? 0);
        const minAmt = Number(args[1] ?? 0);
        let maxStored = 0;
        for (const [islandId, inv] of ctx.settlements) {
          if (ctx.settlementOwners.get(islandId) !== FACTIONS.PLAYER) continue;
          const v = inv.get(resId);
          if (v > maxStored) maxStored = v;
        }
        return maxStored > minAmt;
      }

      case 'settler_level_greater': {
        const targetLevel = Number(args[0] ?? 0);
        for (const b of ctx.buildings.values()) {
          if (b.ownerId === FACTIONS.PLAYER && b.level > targetLevel) return true;
        }
        return false;
      }

      case 'settlement_inhabitants_greater': {
        const minInhab = Number(args[0] ?? 0);
        let total = 0;
        for (const eb of ctx.econBuildings.values()) {
          if (eb.instance.ownerId === FACTIONS.PLAYER) total += eb.inhabitants;
        }
        return total > minInhab;
      }

      case 'player_balance_greater':
        return ctx.stats.netBalancePerMin > Number(args[0] ?? 0);

      case 'pirates_sunk_greater':
        return (ctx.piratesSunk ?? 0) > Number(args[0] ?? 0);

      case 'gold_greater':
        return (ctx.gold ?? 0) > Number(args[0] ?? 0);

      case 'monument_level_greater': {
        const minLevel = Number(args[0] ?? 0);
        for (const b of ctx.buildings.values()) {
          if (b.ownerId === FACTIONS.PLAYER && b.buildingId === BUILDINGS.MONUMENT && b.level > minLevel) {
            return true;
          }
        }
        return false;
      }

      case 'var_gt':
        return (this.vars[String(args[0] ?? '')] ?? 0) > Number(args[1] ?? 0);

      case 'var_lt':
        return (this.vars[String(args[0] ?? '')] ?? 0) < Number(args[1] ?? 0);

      default:
        return false;
    }
  }

  private isBuildingConnectedToType(
    a: BuildingInstanceData,
    targetType: number,
    ctx: ScenarioEvalContext,
  ): boolean {
    const aRoads = this.collectAdjacentRoads(a, ctx.grid);
    if (aRoads.length === 0) return false;
    for (const b of ctx.buildings.values()) {
      if (b.ownerId !== FACTIONS.PLAYER || b.buildingId !== targetType) continue;
      const bRoads = this.collectAdjacentRoads(b, ctx.grid);
      for (const s of aRoads) {
        for (const e of bRoads) {
          const p = ctx.pathfinder.findRoadPath(ctx.grid, s[0], s[1], e[0], e[1]);
          if (p) return true;
        }
      }
    }
    return false;
  }

  private collectAdjacentRoads(b: BuildingInstanceData, grid: WorldGrid): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (let x = b.x; x < b.x + b.sizeX; x++) {
      if (grid.isRoad(x, b.y - 1)) out.push([x, b.y - 1]);
      if (grid.isRoad(x, b.y + b.sizeY)) out.push([x, b.y + b.sizeY]);
    }
    for (let y = b.y; y < b.y + b.sizeY; y++) {
      if (grid.isRoad(b.x - 1, y)) out.push([b.x - 1, y]);
      if (grid.isRoad(b.x + b.sizeX, y)) out.push([b.x + b.sizeX, y]);
    }
    return out;
  }
}
