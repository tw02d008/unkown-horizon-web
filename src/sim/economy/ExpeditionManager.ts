import { TICK_RATE } from '../../shared/constants';
import {
  EXPEDITION_DEFS,
  EXPANSION_ITEMS,
  EXPANSION_ITEM_BY_ID,
  isIslandItemId,
  isShipItemId,
  type ActiveExpeditionView,
  type ExpeditionDilemmaView,
  type ExpeditionKind,
  type ExpansionItemId,
  type OwnedItemEntry,
  type SavedExpeditionManagerState,
  type SavedExpeditionRecord,
} from '../../shared/expansion';
import type { SeededPRNG } from '../core/SeededPRNG';
import type { ShipEntity } from '../entities/ShipEntity';
import type { PlayerWallet } from './Storage';

interface DilemmaTemplate {
  readonly kind: ExpeditionKind | 'any';
  readonly titleDe: string;
  readonly promptDe: string;
  readonly choice0Label: string;
  readonly choice1Label: string;
  readonly safeGoldBonus: number;
  readonly boldGoldBonus: number;
  readonly boldRiskHullDamage: number;
  readonly boldSuccessChance: number;
}

const DILEMMA_TEMPLATES: readonly DilemmaTemplate[] = [
  {
    kind: 'treasure',
    titleDe: 'Nebelbank vor dem Korallenriff',
    promptDe: 'Euer Ausguck sichtet ein altes Schiffswrack im dichten Nebel zwischen spitzen Klippen.',
    choice0Label: '🛡 Umsichtig umsegeln (+80 G, sicher)',
    choice1Label: '⚡ Wrack plündern (+240 G & Item-Chance, Risiko)',
    safeGoldBonus: 80,
    boldGoldBonus: 240,
    boldRiskHullDamage: 28,
    boldSuccessChance: 0.68,
  },
  {
    kind: 'spice_route',
    titleDe: 'Exotischer Basar am Kap',
    promptDe: 'Fremde Kaufleute bieten seltene Gewürzballen und alte Zunftbriefe zu einem kühnen Preis an.',
    choice0Label: '🛡 Solide Ware handeln (+110 G, sicher)',
    choice1Label: '⚡ Seltene Truhe ersteigern (+220 G & Item-Chance)',
    safeGoldBonus: 110,
    boldGoldBonus: 220,
    boldRiskHullDamage: 18,
    boldSuccessChance: 0.72,
  },
  {
    kind: 'privateer',
    titleDe: 'Schmugglerbucht im Abendrot',
    promptDe: 'Ein schwer beladener Korsaren-Segler ankert ungeschützt hinter einer Felszunge.',
    choice0Label: '🛡 Nur Beiboote kapern (+120 G, sicher)',
    choice1Label: '⚔ Direkt entern (+320 G & Schiffs-Item, Risiko)',
    safeGoldBonus: 120,
    boldGoldBonus: 320,
    boldRiskHullDamage: 40,
    boldSuccessChance: 0.65,
  },
  {
    kind: 'any',
    titleDe: 'Günstiger Passatwind',
    promptDe: 'Ein kräftiger Rückenwind eröffnet eine unerforschte Abkürzung durch offene See.',
    choice0Label: '🛡 Auf bekannter Route bleiben (+90 G)',
    choice1Label: '⚡ Abkürzung wagen (+210 G & Item-Bonus)',
    safeGoldBonus: 90,
    boldGoldBonus: 210,
    boldRiskHullDamage: 22,
    boldSuccessChance: 0.74,
  },
];

export interface ExpeditionStepResult {
  readonly changed: boolean;
  readonly notices: Array<{ ownerId: number; text: string; isError?: boolean }>;
}

/**
 * Deterministic manager for overseas ship expeditions, mid-voyage dilemmas,
 * and permanent ship/island equipment items.
 */
export class ExpeditionManager {
  nextExpeditionId = 1;
  readonly active: SavedExpeditionRecord[] = [];
  readonly ownedItemsByOwner = new Map<number, Map<ExpansionItemId, number>>();
  readonly islandItems = new Map<number, ExpansionItemId>();

  clear(): void {
    this.nextExpeditionId = 1;
    this.active.length = 0;
    this.ownedItemsByOwner.clear();
    this.islandItems.clear();
  }

  private getOwnerBag(ownerId: number): Map<ExpansionItemId, number> {
    let bag = this.ownedItemsByOwner.get(ownerId);
    if (!bag) {
      bag = new Map<ExpansionItemId, number>();
      this.ownedItemsByOwner.set(ownerId, bag);
    }
    return bag;
  }

  grantItem(ownerId: number, itemId: ExpansionItemId, count = 1): void {
    if (count <= 0) return;
    const bag = this.getOwnerBag(ownerId);
    bag.set(itemId, (bag.get(itemId) ?? 0) + count);
  }

  getOwnedItems(ownerId: number): OwnedItemEntry[] {
    const bag = this.ownedItemsByOwner.get(ownerId);
    if (!bag) return [];
    const out: OwnedItemEntry[] = [];
    for (const def of EXPANSION_ITEMS) {
      const count = bag.get(def.id) ?? 0;
      if (count > 0) out.push({ itemId: def.id, count });
    }
    return out;
  }

  getIslandItem(islandId: number): ExpansionItemId | null {
    return this.islandItems.get(islandId) ?? null;
  }

  getIslandItemsSnapshot(): Record<number, ExpansionItemId> {
    const out: Record<number, ExpansionItemId> = {};
    for (const [islandId, itemId] of this.islandItems) {
      out[islandId] = itemId;
    }
    return out;
  }

  startExpedition(
    ownerId: number,
    ship: ShipEntity,
    kind: ExpeditionKind,
    tick: number,
    wallet: PlayerWallet,
    prng: SeededPRNG,
  ): { ok: true; record: SavedExpeditionRecord } | { ok: false; reason: string } {
    if (ship.ownerId !== ownerId) {
      return { ok: false, reason: 'Dieses Schiff gehört dir nicht.' };
    }
    if (ship.onExpedition) {
      return { ok: false, reason: 'Das Schiff befindet sich bereits auf einer Expedition.' };
    }
    const def = EXPEDITION_DEFS[kind];
    if (!def) {
      return { ok: false, reason: 'Unbekannte Expeditionsart.' };
    }
    if (wallet.gold < def.costGold) {
      return { ok: false, reason: `Nicht genug Gold (${def.costGold} G benötigt).` };
    }

    wallet.gold -= def.costGold;
    ship.onExpedition = true;
    ship.setPath([]);
    ship.tradeRoute = null;
    ship.escortShipId = null;
    ship.patrolOrigin = null;
    ship.patrolTarget = null;
    ship.attackTargetShipId = 0;
    ship.attackTargetBuildingId = 0;

    // Pick matching dilemma template deterministically
    const matchingIndices: number[] = [];
    for (let i = 0; i < DILEMMA_TEMPLATES.length; i++) {
      const tpl = DILEMMA_TEMPLATES[i];
      if (tpl && (tpl.kind === kind || tpl.kind === 'any')) {
        matchingIndices.push(i);
      }
    }
    const pickIdx = matchingIndices[Math.floor(prng.next() * matchingIndices.length)] ?? 0;

    const record: SavedExpeditionRecord = {
      id: this.nextExpeditionId++,
      ownerId,
      shipId: ship.id,
      shipName: ship.name,
      kind,
      startedTick: tick,
      durationTicks: def.durationSec * TICK_RATE,
      dilemmaTriggered: false,
      dilemmaResolved: false,
      dilemmaIndex: pickIdx,
      bonusGoldAccum: 0,
      hullDamageOnReturn: 0,
      guaranteedItem: false,
    };
    this.active.push(record);
    return { ok: true, record };
  }

  resolveChoice(
    ownerId: number,
    expeditionId: number,
    choiceIndex: 0 | 1,
    prng: SeededPRNG,
  ): { ok: true; message: string } | { ok: false; reason: string } {
    const rec = this.active.find((e) => e.id === expeditionId && e.ownerId === ownerId);
    if (!rec) return { ok: false, reason: 'Expedition nicht gefunden.' };
    if (!rec.dilemmaTriggered || rec.dilemmaResolved) {
      return { ok: false, reason: 'Kein offenes Expeditions-Ereignis.' };
    }

    const tpl = DILEMMA_TEMPLATES[rec.dilemmaIndex] ?? DILEMMA_TEMPLATES[0]!;
    rec.dilemmaResolved = true;

    if (choiceIndex === 0) {
      rec.bonusGoldAccum += tpl.safeGoldBonus;
      return {
        ok: true,
        message: `🧭 ${rec.shipName}: Umsichtiger Kurs gewählt (+${tpl.safeGoldBonus} G Bonus).`,
      };
    }

    const roll = prng.next();
    if (roll <= tpl.boldSuccessChance) {
      rec.bonusGoldAccum += tpl.boldGoldBonus;
      rec.guaranteedItem = true;
      return {
        ok: true,
        message: `🎉 ${rec.shipName}: Kühnes Manöver geglückt! (+${tpl.boldGoldBonus} G & seltenes Item gesichert)`,
      };
    }

    rec.bonusGoldAccum += Math.round(tpl.safeGoldBonus * 0.6);
    rec.hullDamageOnReturn += tpl.boldRiskHullDamage;
    return {
      ok: true,
      message: `⚠ ${rec.shipName}: Rauer Seegang! Leichte Rumpfschäden (-${tpl.boldRiskHullDamage} TP), aber Ladung gerettet.`,
    };
  }

  equipShipItem(
    ownerId: number,
    ship: ShipEntity,
    itemId: ExpansionItemId | null,
  ): { ok: true; message: string } | { ok: false; reason: string } {
    if (ship.ownerId !== ownerId) return { ok: false, reason: 'Dieses Schiff gehört dir nicht.' };
    if (ship.onExpedition) return { ok: false, reason: 'Schiff ist gerade auf Expedition.' };

    const bag = this.getOwnerBag(ownerId);
    const prev = ship.equippedItemId;

    if (itemId === null) {
      if (!prev) return { ok: false, reason: 'Kein Item ausgerüstet.' };
      ship.equippedItemId = null;
      bag.set(prev, (bag.get(prev) ?? 0) + 1);
      ship.hp = Math.min(ship.hp, ship.getEffectiveMaxHp());
      return { ok: true, message: `📦 ${EXPANSION_ITEM_BY_ID[prev].nameDe} von ${ship.name} abgelegt.` };
    }

    if (!isShipItemId(itemId)) {
      return { ok: false, reason: 'Dieses Item kann nur auf Inseln ausgerüstet werden.' };
    }
    if (prev === itemId) {
      return { ok: false, reason: 'Item ist bereits ausgerüstet.' };
    }
    const owned = bag.get(itemId) ?? 0;
    if (owned <= 0) {
      return { ok: false, reason: 'Du besitzt dieses Item nicht im Lager.' };
    }

    if (owned === 1) bag.delete(itemId);
    else bag.set(itemId, owned - 1);

    if (prev) {
      bag.set(prev, (bag.get(prev) ?? 0) + 1);
    }
    ship.equippedItemId = itemId;
    if (itemId === 'reinforced_hull') {
      const nextMax = ship.getEffectiveMaxHp();
      ship.hp = Math.min(nextMax, ship.hp + Math.round(ship.maxHp * 0.35));
    } else {
      ship.hp = Math.min(ship.hp, ship.getEffectiveMaxHp());
    }
    return {
      ok: true,
      message: `✨ ${EXPANSION_ITEM_BY_ID[itemId].nameDe} auf ${ship.name} ausgerüstet!`,
    };
  }

  equipIslandItem(
    ownerId: number,
    islandId: number,
    islandOwnerId: number | undefined,
    itemId: ExpansionItemId | null,
  ): { ok: true; message: string } | { ok: false; reason: string } {
    if (islandOwnerId !== ownerId) {
      return { ok: false, reason: 'Diese Insel gehört dir nicht.' };
    }
    const bag = this.getOwnerBag(ownerId);
    const prev = this.islandItems.get(islandId) ?? null;

    if (itemId === null) {
      if (!prev) return { ok: false, reason: 'Kein Insel-Item aktiv.' };
      this.islandItems.delete(islandId);
      bag.set(prev, (bag.get(prev) ?? 0) + 1);
      return { ok: true, message: `📦 ${EXPANSION_ITEM_BY_ID[prev].nameDe} von der Insel entfernt.` };
    }

    if (!isIslandItemId(itemId)) {
      return { ok: false, reason: 'Dieses Item ist für Schiffe bestimmt.' };
    }
    if (prev === itemId) {
      return { ok: false, reason: 'Item ist auf dieser Insel bereits aktiv.' };
    }
    const owned = bag.get(itemId) ?? 0;
    if (owned <= 0) {
      return { ok: false, reason: 'Du besitzt dieses Item nicht im Lager.' };
    }

    if (owned === 1) bag.delete(itemId);
    else bag.set(itemId, owned - 1);

    if (prev) {
      bag.set(prev, (bag.get(prev) ?? 0) + 1);
    }
    this.islandItems.set(islandId, itemId);
    return {
      ok: true,
      message: `✨ ${EXPANSION_ITEM_BY_ID[itemId].nameDe} auf Insel #${islandId} aktiviert!`,
    };
  }

  step(
    tick: number,
    prng: SeededPRNG,
    ships: ReadonlyMap<number, ShipEntity>,
    getWallet: (ownerId: number) => PlayerWallet | undefined,
  ): ExpeditionStepResult {
    let changed = false;
    const notices: Array<{ ownerId: number; text: string; isError?: boolean }> = [];

    for (let i = this.active.length - 1; i >= 0; i--) {
      const rec = this.active[i]!;
      const elapsed = Math.max(0, tick - rec.startedTick);
      const progress = rec.durationTicks > 0 ? elapsed / rec.durationTicks : 1;

      if (!rec.dilemmaTriggered && progress >= 0.45) {
        rec.dilemmaTriggered = true;
        changed = true;
        const tpl = DILEMMA_TEMPLATES[rec.dilemmaIndex] ?? DILEMMA_TEMPLATES[0]!;
        notices.push({
          ownerId: rec.ownerId,
          text: `🧭 Expedition (${rec.shipName}): ${tpl.titleDe} — Entscheidung im Schiffs-Inspektor!`,
        });
      }

      // Auto-pick cautious option if unanswered by 88% so multiplayer matches never hang
      if (rec.dilemmaTriggered && !rec.dilemmaResolved && progress >= 0.88) {
        const tpl = DILEMMA_TEMPLATES[rec.dilemmaIndex] ?? DILEMMA_TEMPLATES[0]!;
        rec.dilemmaResolved = true;
        rec.bonusGoldAccum += tpl.safeGoldBonus;
        changed = true;
      }

      if (elapsed >= rec.durationTicks) {
        this.active.splice(i, 1);
        changed = true;

        const ship = ships.get(rec.shipId);
        if (ship) {
          ship.onExpedition = false;
          if (rec.hullDamageOnReturn > 0) {
            ship.hp = Math.max(15, ship.hp - rec.hullDamageOnReturn);
          }
        }

        const def = EXPEDITION_DEFS[rec.kind];
        const baseGold =
          def.rewardGoldMin + Math.floor(prng.next() * (def.rewardGoldMax - def.rewardGoldMin + 1));
        const totalGold = baseGold + rec.bonusGoldAccum;
        const wallet = getWallet(rec.ownerId);
        if (wallet) wallet.gold += totalGold;

        // Award permanent item (high chance: 85% or 100% if guaranteed from dilemma)
        let awardedItem: ExpansionItemId | null = null;
        if (rec.guaranteedItem || prng.next() < 0.85) {
          awardedItem = this.pickRewardItem(rec.ownerId, def.preferredScope, prng);
          this.grantItem(rec.ownerId, awardedItem, 1);
        }

        const itemSuffix = awardedItem
          ? ` & ${EXPANSION_ITEM_BY_ID[awardedItem].icon} ${EXPANSION_ITEM_BY_ID[awardedItem].nameDe}!`
          : '!';
        notices.push({
          ownerId: rec.ownerId,
          text: `🏆 Expedition „${def.nameDe}“ (${rec.shipName}) zurückgekehrt: +${totalGold} G${itemSuffix}`,
        });
      }
    }

    return { changed, notices };
  }

  private pickRewardItem(
    ownerId: number,
    preferredScope: 'ship' | 'island' | 'any',
    prng: SeededPRNG,
  ): ExpansionItemId {
    const pool =
      preferredScope === 'any'
        ? EXPANSION_ITEMS
        : EXPANSION_ITEMS.filter((it) => it.scope === preferredScope);
    const bag = this.ownedItemsByOwner.get(ownerId);
    const unowned = pool.filter((it) => (bag?.get(it.id) ?? 0) === 0);
    const candidates = unowned.length > 0 ? unowned : pool;
    const idx = Math.floor(prng.next() * candidates.length) % candidates.length;
    return candidates[idx]?.id ?? 'copper_sheathing';
  }

  getViewsForOwner(ownerId: number, tick: number): ActiveExpeditionView[] {
    const out: ActiveExpeditionView[] = [];
    for (const rec of this.active) {
      if (rec.ownerId !== ownerId) continue;
      const elapsed = Math.max(0, tick - rec.startedTick);
      const progress = rec.durationTicks > 0 ? Math.max(0, Math.min(1, elapsed / rec.durationTicks)) : 1;
      const remainingSec = Math.max(0, Math.ceil((rec.durationTicks - elapsed) / TICK_RATE));
      let dilemma: ExpeditionDilemmaView | null = null;
      if (rec.dilemmaTriggered && !rec.dilemmaResolved) {
        const tpl = DILEMMA_TEMPLATES[rec.dilemmaIndex] ?? DILEMMA_TEMPLATES[0]!;
        dilemma = {
          titleDe: tpl.titleDe,
          promptDe: tpl.promptDe,
          choice0Label: tpl.choice0Label,
          choice1Label: tpl.choice1Label,
        };
      }
      out.push({
        id: rec.id,
        ownerId: rec.ownerId,
        shipId: rec.shipId,
        shipName: rec.shipName,
        kind: rec.kind,
        progress,
        remainingSec,
        dilemma,
        bonusGoldAccum: rec.bonusGoldAccum,
      });
    }
    return out;
  }

  exportState(): SavedExpeditionManagerState {
    const ownedItemsByOwner: Record<number, Partial<Record<ExpansionItemId, number>>> = {};
    for (const [ownerId, bag] of this.ownedItemsByOwner) {
      const obj: Partial<Record<ExpansionItemId, number>> = {};
      for (const [itemId, count] of bag) {
        if (count > 0) obj[itemId] = count;
      }
      ownedItemsByOwner[ownerId] = obj;
    }
    const islandItems: Record<number, ExpansionItemId> = {};
    for (const [islandId, itemId] of this.islandItems) {
      islandItems[islandId] = itemId;
    }
    return {
      nextExpeditionId: this.nextExpeditionId,
      active: this.active.map((r) => ({ ...r })),
      ownedItemsByOwner,
      islandItems,
    };
  }

  importState(saved?: SavedExpeditionManagerState): void {
    this.clear();
    if (!saved) return;
    this.nextExpeditionId = saved.nextExpeditionId ?? 1;
    for (const r of saved.active ?? []) {
      this.active.push({ ...r });
    }
    for (const [ownerKey, rawBag] of Object.entries(saved.ownedItemsByOwner ?? {})) {
      const ownerId = Number.parseInt(ownerKey, 10);
      if (!Number.isFinite(ownerId) || !rawBag) continue;
      const bag = new Map<ExpansionItemId, number>();
      for (const [itemKey, count] of Object.entries(rawBag)) {
        if (typeof count === 'number' && count > 0 && itemKey in EXPANSION_ITEM_BY_ID) {
          bag.set(itemKey as ExpansionItemId, count);
        }
      }
      this.ownedItemsByOwner.set(ownerId, bag);
    }
    for (const [islKey, itemId] of Object.entries(saved.islandItems ?? {})) {
      const islId = Number.parseInt(islKey, 10);
      if (Number.isFinite(islId) && itemId in EXPANSION_ITEM_BY_ID) {
        this.islandItems.set(islId, itemId);
      }
    }
  }
}
