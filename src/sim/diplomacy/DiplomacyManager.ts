import { FACTIONS } from '../../shared/constants';
import type {
  DiplomaticEvent,
  DiplomaticProposal,
  DiplomaticProposalKind,
  DiplomaticRelationRecord,
  DiplomaticStance,
  EventSeverity,
  FactionKind,
  SavedDiplomacyState,
} from '../../shared/types';

export interface FactionInfo {
  readonly id: number;
  readonly name: string;
  readonly kind: FactionKind;
  readonly personality?: 'mercantile' | 'martial';
}

export const WORLD_FACTIONS: readonly FactionInfo[] = [
  { id: FACTIONS.PLAYER, name: 'Spieler', kind: 'human' },
  { id: FACTIONS.AI_OPPONENT, name: 'Vasco da Gama', kind: 'ai', personality: 'mercantile' },
  { id: FACTIONS.AI_OPPONENT_2, name: 'Admiral Barbarossa', kind: 'ai', personality: 'martial' },
  { id: FACTIONS.FREE_TRADER, name: 'Freihändler', kind: 'trader' },
  { id: FACTIONS.PIRATES, name: 'Schwarze Korsaren', kind: 'pirate' },
];

const STANCE_LABELS: Record<DiplomaticStance, string> = {
  war: 'Krieg',
  neutral: 'Neutralität',
  trade: 'Handelsvertrag',
  alliance: 'Allianz',
};

function makePairKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Symmetrical faction diplomacy matrix handling War, Neutrality, Trade Treaties,
 * Alliances, Reputation, interactive AI proposals, and deterministic event logging.
 */
export class DiplomacyManager {
  private readonly relations = new Map<string, DiplomaticRelationRecord>();
  private readonly eventLog: DiplomaticEvent[] = [];
  private readonly proposals: DiplomaticProposal[] = [];
  private nextProposalId = 1;

  constructor() {
    this.resetDefaults();
  }

  resetDefaults(): void {
    this.relations.clear();
    this.eventLog.length = 0;
    this.proposals.length = 0;
    this.nextProposalId = 1;
    this.setRelation(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT, 'neutral', 50);
    this.setRelation(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT_2, 'neutral', 40);
    this.setRelation(FACTIONS.PLAYER, FACTIONS.FREE_TRADER, 'trade', 75);
    this.setRelation(FACTIONS.PLAYER, FACTIONS.PIRATES, 'war', 15);
    this.setRelation(FACTIONS.AI_OPPONENT, FACTIONS.AI_OPPONENT_2, 'neutral', 45);
    this.setRelation(FACTIONS.AI_OPPONENT, FACTIONS.FREE_TRADER, 'trade', 70);
    this.setRelation(FACTIONS.AI_OPPONENT, FACTIONS.PIRATES, 'war', 15);
    this.setRelation(FACTIONS.AI_OPPONENT_2, FACTIONS.FREE_TRADER, 'trade', 60);
    this.setRelation(FACTIONS.AI_OPPONENT_2, FACTIONS.PIRATES, 'war', 10);
    this.setRelation(FACTIONS.FREE_TRADER, FACTIONS.PIRATES, 'neutral', 40);
  }

  private setRelation(a: number, b: number, stance: DiplomaticStance, reputation: number): void {
    const low = Math.min(a, b);
    const high = Math.max(a, b);
    if (low === high) return;
    this.relations.set(makePairKey(low, high), {
      factionA: low,
      factionB: high,
      stance,
      reputation: Math.max(0, Math.min(100, reputation)),
    });
  }

  getRelation(a: number, b: number): DiplomaticRelationRecord {
    if (a === b) return { factionA: a, factionB: b, stance: 'alliance', reputation: 100 };
    const existing = this.relations.get(makePairKey(a, b));
    if (existing) return existing;
    return {
      factionA: Math.min(a, b),
      factionB: Math.max(a, b),
      stance: 'neutral',
      reputation: 50,
    };
  }

  getStance(a: number, b: number): DiplomaticStance {
    return this.getRelation(a, b).stance;
  }

  getReputation(a: number, b: number): number {
    return this.getRelation(a, b).reputation;
  }

  canTrade(a: number, b: number): boolean {
    const st = this.getStance(a, b);
    return st === 'trade' || st === 'alliance' || st === 'neutral';
  }

  areAllies(a: number, b: number): boolean {
    return a === b || this.getStance(a, b) === 'alliance';
  }

  areEnemies(a: number, b: number): boolean {
    return this.getStance(a, b) === 'war';
  }

  adjustReputation(a: number, b: number, delta: number): void {
    if (a === b) return;
    const rel = this.getRelation(a, b);
    rel.reputation = Math.max(0, Math.min(100, rel.reputation + delta));
    this.relations.set(makePairKey(a, b), rel);
  }

  setStance(a: number, b: number, nextStance: DiplomaticStance, tick: number, reason?: string): boolean {
    if (a === b) return false;
    const rel = this.getRelation(a, b);
    const prev = rel.stance;
    rel.stance = nextStance;
    if (nextStance === 'war') rel.reputation = Math.min(rel.reputation, 15);
    else if (nextStance === 'trade') rel.reputation = Math.max(rel.reputation, 65);
    else if (nextStance === 'alliance') rel.reputation = Math.max(rel.reputation, 85);
    else if (nextStance === 'neutral') rel.reputation = Math.max(40, Math.min(60, rel.reputation));
    this.relations.set(makePairKey(a, b), rel);

    if (prev !== nextStance) {
      const fA = WORLD_FACTIONS.find((f) => f.id === a)?.name ?? `Partei ${a}`;
      const fB = WORLD_FACTIONS.find((f) => f.id === b)?.name ?? `Partei ${b}`;
      const suffix = reason ? ` (${reason})` : '';
      this.pushEvent(tick, `${fA} ↔ ${fB}: ${STANCE_LABELS[nextStance]}${suffix}`);
      return true;
    }
    return false;
  }

  hasPendingProposalFrom(factionId: number): boolean {
    return this.proposals.some((p) => p.fromFactionId === factionId);
  }

  pushProposal(
    fromFactionId: number,
    kind: DiplomaticProposalKind,
    goldAmount: number,
    message: string,
    createdTick: number,
    durationTicks = 16 * 120,
  ): DiplomaticProposal {
    const name = WORLD_FACTIONS.find((f) => f.id === fromFactionId)?.name ?? `Partei ${fromFactionId}`;
    const proposal: DiplomaticProposal = {
      id: this.nextProposalId++,
      fromFactionId,
      fromFactionName: name,
      kind,
      goldAmount,
      message,
      createdTick,
      expiresTick: createdTick + durationTicks,
    };
    this.proposals.push(proposal);
    if (this.proposals.length > 6) {
      this.proposals.shift();
    }
    this.pushEvent(createdTick, `📜 ${name}: ${message}`, { kind: kind === 'tribute_demand' ? 'warn' : 'info' });
    return proposal;
  }

  getProposals(): DiplomaticProposal[] {
    return this.proposals.map((p) => ({ ...p }));
  }

  consumeProposal(proposalId: number): DiplomaticProposal | null {
    const idx = this.proposals.findIndex((p) => p.id === proposalId);
    if (idx < 0) return null;
    const [removed] = this.proposals.splice(idx, 1);
    return removed ?? null;
  }

  expireProposals(tick: number): boolean {
    let changed = false;
    for (let i = this.proposals.length - 1; i >= 0; i--) {
      const p = this.proposals[i];
      if (p && tick >= p.expiresTick) {
        this.proposals.splice(i, 1);
        changed = true;
      }
    }
    return changed;
  }

  pushEvent(
    tick: number,
    text: string,
    meta?: { kind?: EventSeverity; x?: number; y?: number },
  ): void {
    this.eventLog.push({
      tick,
      text,
      ...(meta?.kind ? { kind: meta.kind } : {}),
      ...(meta?.x !== undefined ? { x: meta.x } : {}),
      ...(meta?.y !== undefined ? { y: meta.y } : {}),
    });
    if (this.eventLog.length > 40) {
      this.eventLog.shift();
    }
  }

  getEvents(): DiplomaticEvent[] {
    return [...this.eventLog];
  }

  exportState(): SavedDiplomacyState {
    const out: DiplomaticRelationRecord[] = [];
    for (const rel of this.relations.values()) {
      out.push({ ...rel });
    }
    return {
      relations: out,
      proposals: this.proposals.map((p) => ({ ...p })),
      nextProposalId: this.nextProposalId,
    };
  }

  restoreState(saved?: SavedDiplomacyState): void {
    this.resetDefaults();
    if (!saved) return;
    for (let i = 0; i < saved.relations.length; i++) {
      const r = saved.relations[i];
      if (!r) continue;
      this.setRelation(r.factionA, r.factionB, r.stance, r.reputation);
    }
    if (saved.proposals) {
      for (const p of saved.proposals) {
        this.proposals.push({ ...p });
      }
    }
    if (saved.nextProposalId && saved.nextProposalId > this.nextProposalId) {
      this.nextProposalId = saved.nextProposalId;
    }
  }
}
