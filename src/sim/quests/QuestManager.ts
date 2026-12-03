import { BUILDINGS, FACTIONS, RES, TICK_RATE, TIER } from '../../shared/constants';
import { getGermanBuildingName, getGermanResourceName } from '../../shared/deNames';
import type {
  GameData,
  SavedQuestManagerState,
  SavedSideQuestRecord,
  SideQuestGiverKind,
  SideQuestView,
} from '../../shared/types';

const MAX_CONCURRENT_QUESTS = 2;
const INITIAL_SPAWN_DELAY_TICKS = TICK_RATE * 120;
const NEXT_SPAWN_MIN_TICKS = TICK_RATE * 210;
const NEXT_SPAWN_MAX_TICKS = TICK_RATE * 330;
const OFFER_TTL_TICKS = TICK_RATE * 240;
const ACTIVE_TTL_TICKS = TICK_RATE * 480;

export interface QuestRewardPayload {
  readonly gold: number;
  readonly giverFactionId: number;
  readonly reputation: number;
  readonly resourceId?: number;
  readonly resourceAmount?: number;
}

export interface QuestEvalContext {
  readonly tick: number;
  readonly unlockedTier: number;
  readonly hasPlayerWarehouse: boolean;
  readonly inhabitants: number;
  readonly piratesSunk: number;
  readonly piratesEnabled: boolean;
  readonly hasActivePirateShips: boolean;
  readonly friendlyAiFactions: ReadonlyArray<{ readonly id: number; readonly name: string }>;
  readonly gameData: GameData;
  readonly countPlayerBuilding: (buildingId: number) => number;
  readonly getActiveResourceAmount: (resourceId: number) => number;
  readonly consumeActiveResource: (resourceId: number, amount: number) => boolean;
  readonly grantReward: (reward: QuestRewardPayload) => void;
  readonly onQuestEvent: (text: string, kind: 'info' | 'warn' | 'success') => void;
  readonly nextFloat: () => number;
}

interface DeliverySpec {
  readonly resourceId: number;
  readonly minTier: number;
  readonly maxTier: number;
  readonly amount: number;
  readonly rewardGold: number;
  readonly bonusResId?: number;
  readonly bonusResAmount?: number;
}

const DELIVERY_SPECS: readonly DeliverySpec[] = [
  { resourceId: RES.BOARDS, minTier: TIER.SAILORS, maxTier: TIER.SETTLERS, amount: 12, rewardGold: 420, bonusResId: RES.TOOLS, bonusResAmount: 3 },
  { resourceId: RES.FOOD, minTier: TIER.SAILORS, maxTier: TIER.PIONEERS, amount: 10, rewardGold: 380, bonusResId: RES.BOARDS, bonusResAmount: 6 },
  { resourceId: RES.BRICKS, minTier: TIER.PIONEERS, maxTier: TIER.CITIZENS, amount: 10, rewardGold: 620, bonusResId: RES.TOOLS, bonusResAmount: 4 },
  { resourceId: RES.TEXTILE, minTier: TIER.PIONEERS, maxTier: TIER.CITIZENS, amount: 8, rewardGold: 680 },
  { resourceId: RES.TOOLS, minTier: TIER.PIONEERS, maxTier: TIER.MERCHANTS, amount: 8, rewardGold: 780 },
  { resourceId: RES.SALT, minTier: TIER.SETTLERS, maxTier: TIER.MERCHANTS, amount: 8, rewardGold: 850 },
  { resourceId: RES.TOBACCO_PRODUCTS, minTier: TIER.SETTLERS, maxTier: TIER.ARISTOCRATS, amount: 8, rewardGold: 950 },
  { resourceId: RES.LIQUOR, minTier: TIER.CITIZENS, maxTier: TIER.ARISTOCRATS, amount: 8, rewardGold: 1100 },
  { resourceId: RES.CANNON, minTier: TIER.CITIZENS, maxTier: TIER.ARISTOCRATS, amount: 4, rewardGold: 1450 },
  { resourceId: RES.CONFECTIONERY, minTier: TIER.MERCHANTS, maxTier: TIER.ARISTOCRATS, amount: 8, rewardGold: 1650 },
];

interface BuildQuestSpec {
  readonly buildingId: number;
  readonly minTier: number;
  readonly maxTier: number;
  readonly rewardGold: number;
  readonly bonusResId?: number;
  readonly bonusResAmount?: number;
}

const BUILD_QUEST_SPECS: readonly BuildQuestSpec[] = [
  { buildingId: BUILDINGS.PAVILION, minTier: TIER.SAILORS, maxTier: TIER.PIONEERS, rewardGold: 360, bonusResId: RES.BOARDS, bonusResAmount: 5 },
  { buildingId: BUILDINGS.VILLAGE_SCHOOL, minTier: TIER.PIONEERS, maxTier: TIER.SETTLERS, rewardGold: 520, bonusResId: RES.BRICKS, bonusResAmount: 5 },
  { buildingId: BUILDINGS.FIRE_STATION, minTier: TIER.PIONEERS, maxTier: TIER.SETTLERS, rewardGold: 500, bonusResId: RES.TOOLS, bonusResAmount: 3 },
  { buildingId: BUILDINGS.BOAT_BUILDER, minTier: TIER.PIONEERS, maxTier: TIER.CITIZENS, rewardGold: 650 },
  { buildingId: BUILDINGS.TAVERN, minTier: TIER.SETTLERS, maxTier: TIER.CITIZENS, rewardGold: 720 },
  { buildingId: BUILDINGS.DOCTOR, minTier: TIER.SETTLERS, maxTier: TIER.CITIZENS, rewardGold: 760 },
  { buildingId: BUILDINGS.PUBLIC_BATH, minTier: TIER.CITIZENS, maxTier: TIER.MERCHANTS, rewardGold: 980 },
  { buildingId: BUILDINGS.BARRACKS, minTier: TIER.SETTLERS, maxTier: TIER.ARISTOCRATS, rewardGold: 920 },
];

/**
 * Dynamic side-quest generator & tracker for freeplay and scenario sessions.
 * Strictly DOM-free and deterministic via the simulation PRNG.
 */
export class QuestManager {
  private quests: SavedSideQuestRecord[] = [];
  private nextQuestId = 1;
  private nextSpawnTick = INITIAL_SPAWN_DELAY_TICKS;
  private completedCount = 0;

  getCompletedCount(): number {
    return this.completedCount;
  }

  exportState(): SavedQuestManagerState {
    return {
      quests: this.quests.map((q) => ({ ...q })),
      nextQuestId: this.nextQuestId,
      nextSpawnTick: this.nextSpawnTick,
      completedCount: this.completedCount,
    };
  }

  restoreState(saved?: SavedQuestManagerState): void {
    if (!saved) {
      this.quests = [];
      this.nextQuestId = 1;
      this.nextSpawnTick = INITIAL_SPAWN_DELAY_TICKS;
      this.completedCount = 0;
      return;
    }
    this.quests = (saved.quests ?? []).map((q) => ({ ...q }));
    this.nextQuestId = saved.nextQuestId ?? this.quests.length + 1;
    this.nextSpawnTick = saved.nextSpawnTick ?? INITIAL_SPAWN_DELAY_TICKS;
    this.completedCount = saved.completedCount ?? 0;
  }

  step(ctx: QuestEvalContext): { changed: boolean; completedQuest: boolean } {
    let changed = false;
    let completedQuest = false;

    // 1. Evaluate expiration and auto-completion of active quests
    const survivors: SavedSideQuestRecord[] = [];
    for (const q of this.quests) {
      if (ctx.tick >= q.expiresTick) {
        if (q.status === 'active') {
          ctx.onQuestEvent(`⌛ Auftrag abgelaufen: ${q.title} (${q.giverName}).`, 'warn');
        }
        changed = true;
        continue;
      }

      if (q.status === 'active' && q.kind !== 'deliver_goods') {
        const cur = this.computeProgressValue(q, ctx);
        if (cur >= q.targetAmount) {
          this.completeQuestRecord(q, ctx);
          changed = true;
          completedQuest = true;
          continue;
        }
      }

      survivors.push(q);
    }
    this.quests = survivors;

    // 2. Spawn new dynamic quest once the player has founded a settlement
    if (!ctx.hasPlayerWarehouse) {
      if (this.nextSpawnTick < ctx.tick + INITIAL_SPAWN_DELAY_TICKS) {
        this.nextSpawnTick = ctx.tick + INITIAL_SPAWN_DELAY_TICKS;
      }
      return { changed, completedQuest };
    }

    if (this.quests.length < MAX_CONCURRENT_QUESTS && ctx.tick >= this.nextSpawnTick) {
      const spawned = this.spawnQuestNow(ctx);
      if (spawned) {
        changed = true;
      }
      const span = NEXT_SPAWN_MAX_TICKS - NEXT_SPAWN_MIN_TICKS;
      this.nextSpawnTick = ctx.tick + NEXT_SPAWN_MIN_TICKS + Math.floor(ctx.nextFloat() * span);
    }

    return { changed, completedQuest };
  }

  spawnQuestNow(ctx: QuestEvalContext): SavedSideQuestRecord | null {
    if (this.quests.length >= MAX_CONCURRENT_QUESTS) return null;

    const candidates: Array<() => SavedSideQuestRecord | null> = [
      () => this.buildDeliveryQuest(ctx),
      () => this.buildStructureQuest(ctx),
      () => this.buildPopulationQuest(ctx),
    ];
    if (ctx.piratesEnabled && ctx.hasActivePirateShips) {
      candidates.push(() => this.buildPirateQuest(ctx));
    }

    // Shuffle deterministically using PRNG
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(ctx.nextFloat() * (i + 1));
      const tmp = candidates[i]!;
      candidates[i] = candidates[j]!;
      candidates[j] = tmp;
    }

    for (const make of candidates) {
      const record = make();
      if (record) {
        this.quests.push(record);
        ctx.onQuestEvent(
          `📋 Neuer Auftrag von ${record.giverName}: ${record.title} (+${record.rewardGold} Gold).`,
          'info',
        );
        return record;
      }
    }
    return null;
  }

  acceptQuest(questId: number, tick: number): boolean {
    const q = this.quests.find((item) => item.id === questId && item.status === 'offered');
    if (!q) return false;
    q.status = 'active';
    q.createdTick = tick;
    q.expiresTick = tick + ACTIVE_TTL_TICKS;
    return true;
  }

  declineQuest(questId: number): boolean {
    const idx = this.quests.findIndex((item) => item.id === questId);
    if (idx < 0) return false;
    this.quests.splice(idx, 1);
    return true;
  }

  deliverQuest(questId: number, ctx: QuestEvalContext): { ok: boolean; reason?: string } {
    const idx = this.quests.findIndex((item) => item.id === questId);
    if (idx < 0) return { ok: false, reason: 'Auftrag nicht mehr verfügbar.' };
    const q = this.quests[idx]!;
    if (q.kind !== 'deliver_goods' || q.targetResourceId === undefined) {
      return { ok: false, reason: 'Dieser Auftrag schließt automatisch ab.' };
    }
    const available = ctx.getActiveResourceAmount(q.targetResourceId);
    if (available < q.targetAmount) {
      const resName = getGermanResourceName(q.targetResourceId, ctx.gameData);
      return {
        ok: false,
        reason: `Noch nicht genug ${resName} im aktiven Insellager (${available}/${q.targetAmount}).`,
      };
    }
    if (!ctx.consumeActiveResource(q.targetResourceId, q.targetAmount)) {
      return { ok: false, reason: 'Waren konnten nicht aus dem Lager entnommen werden.' };
    }
    this.quests.splice(idx, 1);
    this.completeQuestRecord(q, ctx);
    return { ok: true };
  }

  getViews(ctx: QuestEvalContext): SideQuestView[] {
    return this.quests.map((q) => {
      const currentAmount = this.computeProgressValue(q, ctx);
      const totalTicks = Math.max(1, q.expiresTick - q.createdTick);
      const remainingTicks = Math.max(0, q.expiresTick - ctx.tick);
      const canDeliver =
        q.kind === 'deliver_goods' &&
        q.targetResourceId !== undefined &&
        currentAmount >= q.targetAmount;
      return {
        id: q.id,
        kind: q.kind,
        status: q.status,
        giverKind: q.giverKind,
        giverFactionId: q.giverFactionId,
        giverName: q.giverName,
        title: q.title,
        description: q.description,
        ...(q.targetResourceId !== undefined ? { targetResourceId: q.targetResourceId } : {}),
        ...(q.targetBuildingId !== undefined ? { targetBuildingId: q.targetBuildingId } : {}),
        targetAmount: q.targetAmount,
        currentAmount,
        rewardGold: q.rewardGold,
        rewardReputation: q.rewardReputation,
        ...(q.rewardResourceId !== undefined ? { rewardResourceId: q.rewardResourceId } : {}),
        ...(q.rewardResourceAmount !== undefined ? { rewardResourceAmount: q.rewardResourceAmount } : {}),
        remainingTicks,
        totalTicks,
        canDeliver,
      };
    });
  }

  private computeProgressValue(q: SavedSideQuestRecord, ctx: QuestEvalContext): number {
    switch (q.kind) {
      case 'deliver_goods':
        return q.targetResourceId !== undefined ? ctx.getActiveResourceAmount(q.targetResourceId) : 0;
      case 'sink_pirates':
        return Math.max(0, ctx.piratesSunk - q.baselineValue);
      case 'build_structure':
        return q.targetBuildingId !== undefined
          ? Math.max(0, ctx.countPlayerBuilding(q.targetBuildingId) - q.baselineValue)
          : 0;
      case 'reach_population':
        return ctx.inhabitants;
    }
  }

  private completeQuestRecord(q: SavedSideQuestRecord, ctx: QuestEvalContext): void {
    this.completedCount++;
    ctx.grantReward({
      gold: q.rewardGold,
      giverFactionId: q.giverFactionId,
      reputation: q.rewardReputation,
      ...(q.rewardResourceId !== undefined ? { resourceId: q.rewardResourceId } : {}),
      ...(q.rewardResourceAmount !== undefined ? { resourceAmount: q.rewardResourceAmount } : {}),
    });
    const bonusParts = [`+${q.rewardGold} Gold`];
    if (q.rewardReputation > 0 && q.giverKind === 'ai') {
      bonusParts.push(`+${q.rewardReputation} Ruf`);
    }
    if (q.rewardResourceId !== undefined && q.rewardResourceAmount) {
      bonusParts.push(`+${q.rewardResourceAmount} ${getGermanResourceName(q.rewardResourceId, ctx.gameData)}`);
    }
    ctx.onQuestEvent(`🏅 Auftrag erfüllt: ${q.title} (${bonusParts.join(' · ')})!`, 'success');
  }

  private pickCommercialGiver(ctx: QuestEvalContext): {
    giverKind: SideQuestGiverKind;
    giverFactionId: number;
    giverName: string;
    rewardReputation: number;
  } {
    if (ctx.friendlyAiFactions.length > 0 && ctx.nextFloat() < 0.5) {
      const pick = ctx.friendlyAiFactions[Math.floor(ctx.nextFloat() * ctx.friendlyAiFactions.length)]!;
      return {
        giverKind: 'ai',
        giverFactionId: pick.id,
        giverName: pick.name,
        rewardReputation: 12,
      };
    }
    return {
      giverKind: 'trader',
      giverFactionId: FACTIONS.FREE_TRADER,
      giverName: 'Freihändler',
      rewardReputation: 8,
    };
  }

  private buildDeliveryQuest(ctx: QuestEvalContext): SavedSideQuestRecord | null {
    const activeResIds = new Set(
      this.quests.filter((q) => q.kind === 'deliver_goods').map((q) => q.targetResourceId),
    );
    const eligible = DELIVERY_SPECS.filter(
      (s) =>
        ctx.unlockedTier >= s.minTier &&
        ctx.unlockedTier <= s.maxTier &&
        !activeResIds.has(s.resourceId),
    );
    if (eligible.length === 0) return null;
    const spec = eligible[Math.floor(ctx.nextFloat() * eligible.length)]!;
    const giver = this.pickCommercialGiver(ctx);
    const resName = getGermanResourceName(spec.resourceId, ctx.gameData);
    return {
      id: this.nextQuestId++,
      kind: 'deliver_goods',
      status: 'offered',
      giverKind: giver.giverKind,
      giverFactionId: giver.giverFactionId,
      giverName: giver.giverName,
      title: `Lieferung: ${spec.amount} ${resName}`,
      description: `${giver.giverName} benötigt dringend ${spec.amount} ${resName} aus deinem aktiven Insellager.`,
      targetResourceId: spec.resourceId,
      targetAmount: spec.amount,
      baselineValue: 0,
      rewardGold: spec.rewardGold,
      rewardReputation: giver.rewardReputation,
      ...(spec.bonusResId !== undefined ? { rewardResourceId: spec.bonusResId } : {}),
      ...(spec.bonusResAmount !== undefined ? { rewardResourceAmount: spec.bonusResAmount } : {}),
      createdTick: ctx.tick,
      expiresTick: ctx.tick + OFFER_TTL_TICKS,
    };
  }

  private buildStructureQuest(ctx: QuestEvalContext): SavedSideQuestRecord | null {
    if (this.quests.some((q) => q.kind === 'build_structure')) return null;
    const eligible = BUILD_QUEST_SPECS.filter(
      (s) =>
        ctx.unlockedTier >= s.minTier &&
        ctx.unlockedTier <= s.maxTier &&
        ctx.countPlayerBuilding(s.buildingId) === 0,
    );
    if (eligible.length === 0) return null;
    const spec = eligible[Math.floor(ctx.nextFloat() * eligible.length)]!;
    const bName = getGermanBuildingName(spec.buildingId, ctx.gameData);
    return {
      id: this.nextQuestId++,
      kind: 'build_structure',
      status: 'offered',
      giverKind: 'governor',
      giverFactionId: FACTIONS.PLAYER,
      giverName: 'Statthalter',
      title: `Ausbau: ${bName} errichten`,
      description: `Errichte 1× ${bName}, um deine Siedlung zu stärken.`,
      targetBuildingId: spec.buildingId,
      targetAmount: 1,
      baselineValue: ctx.countPlayerBuilding(spec.buildingId),
      rewardGold: spec.rewardGold,
      rewardReputation: 0,
      ...(spec.bonusResId !== undefined ? { rewardResourceId: spec.bonusResId } : {}),
      ...(spec.bonusResAmount !== undefined ? { rewardResourceAmount: spec.bonusResAmount } : {}),
      createdTick: ctx.tick,
      expiresTick: ctx.tick + OFFER_TTL_TICKS,
    };
  }

  private buildPopulationQuest(ctx: QuestEvalContext): SavedSideQuestRecord | null {
    if (this.quests.some((q) => q.kind === 'reach_population')) return null;
    const delta = ctx.unlockedTier <= TIER.SAILORS ? 10 : ctx.unlockedTier <= TIER.PIONEERS ? 16 : 24;
    const target = Math.max(12, Math.ceil((ctx.inhabitants + delta) / 4) * 4);
    const rewardGold = 320 + ctx.unlockedTier * 180;
    return {
      id: this.nextQuestId++,
      kind: 'reach_population',
      status: 'offered',
      giverKind: 'governor',
      giverFactionId: FACTIONS.PLAYER,
      giverName: 'Statthalter',
      title: `Wachstum: ${target} Einwohner`,
      description: `Lass deine Bevölkerung auf mindestens ${target} zufriedene Einwohner wachsen.`,
      targetAmount: target,
      baselineValue: ctx.inhabitants,
      rewardGold,
      rewardReputation: 0,
      rewardResourceId: RES.BOARDS,
      rewardResourceAmount: 6,
      createdTick: ctx.tick,
      expiresTick: ctx.tick + OFFER_TTL_TICKS,
    };
  }

  private buildPirateQuest(ctx: QuestEvalContext): SavedSideQuestRecord | null {
    if (this.quests.some((q) => q.kind === 'sink_pirates')) return null;
    const giver = this.pickCommercialGiver(ctx);
    const count = ctx.unlockedTier >= TIER.CITIZENS ? 2 : 1;
    const rewardGold = count === 1 ? 850 : 1550;
    return {
      id: this.nextQuestId++,
      kind: 'sink_pirates',
      status: 'offered',
      giverKind: giver.giverKind,
      giverFactionId: giver.giverFactionId,
      giverName: giver.giverName,
      title: count === 1 ? 'Kopfgeld: Piratenschiff versenken' : 'Kopfgeld: 2 Piratenschiffe versenken',
      description: `Befreie die Handelsrouten von ${count === 1 ? 'einem Piratenschiff' : '2 Piratenschiffen'} (Fregatte oder Kanonenturm).`,
      targetAmount: count,
      baselineValue: ctx.piratesSunk,
      rewardGold,
      rewardReputation: Math.max(15, giver.rewardReputation),
      rewardResourceId: RES.CANNON,
      rewardResourceAmount: 2,
      createdTick: ctx.tick,
      expiresTick: ctx.tick + OFFER_TTL_TICKS,
    };
  }
}
