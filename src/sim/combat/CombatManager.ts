import { BUILDINGS, isAiFaction, isHumanFaction, RES, UNIT_ACTION_CODE, UNITS } from '../../shared/constants';
import type {
  BuildingInstanceData,
  FlotsamView,
  ProjectileView,
  SavedFlotsamState,
  SavedProjectileState,
} from '../../shared/types';
import type { SeededPRNG } from '../core/SeededPRNG';
import type { DiplomacyManager } from '../diplomacy/DiplomacyManager';
import type { PlayerWallet } from '../economy/Storage';
import type { GroundUnitEntity } from '../entities/GroundUnitEntity';
import type { ShipEntity } from '../entities/ShipEntity';

interface WeaponProfile {
  range: number;
  damage: number;
  cooldown: number;
}

const SHIP_OF_THE_LINE_WEAPON: WeaponProfile = { range: 9.0, damage: 40, cooldown: 22 };
const FRIGATE_WEAPON: WeaponProfile = { range: 7.5, damage: 25, cooldown: 24 };
const PIRATE_WEAPON: WeaponProfile = { range: 6.5, damage: 14, cooldown: 32 };
const HUKER_WEAPON: WeaponProfile = { range: 5.0, damage: 6, cooldown: 44 };
const WOODEN_TOWER_WEAPON: WeaponProfile = { range: 10.0, damage: 18, cooldown: 28 };
const COASTAL_BATTERY_WEAPON: WeaponProfile = { range: 11.5, damage: 36, cooldown: 26 };
const LOOKOUT_WEAPON: WeaponProfile = { range: 12.0, damage: 8, cooldown: 36 };
const FLOTSAM_TTL_TICKS = 16 * 120;

function getShipWeapon(unitTypeId: number): WeaponProfile | null {
  if (unitTypeId === UNITS.SHIP_OF_THE_LINE) return SHIP_OF_THE_LINE_WEAPON;
  if (unitTypeId === UNITS.FRIGATE) return FRIGATE_WEAPON;
  if (unitTypeId === UNITS.PIRATE_SHIP) return PIRATE_WEAPON;
  if (unitTypeId === UNITS.HUKER_SHIP) return HUKER_WEAPON;
  return null;
}

function getBuildingWeapon(buildingId: number): WeaponProfile | null {
  if (buildingId === BUILDINGS.COASTAL_BATTERY) return COASTAL_BATTERY_WEAPON;
  if (buildingId === BUILDINGS.WOODEN_TOWER) return WOODEN_TOWER_WEAPON;
  if (buildingId === BUILDINGS.LOOKOUT) return LOOKOUT_WEAPON;
  return null;
}

const NON_COMBAT_STRUCTURES = new Set<number>([
  BUILDINGS.TRAIL,
  BUILDINGS.GRAVEL_PATH,
  BUILDINGS.TREE,
  BUILDINGS.MOUNTAIN,
  BUILDINGS.CLAY_DEPOSIT,
  BUILDINGS.STONE_DEPOSIT,
  BUILDINGS.FISH_DEPOSIT,
  BUILDINGS.AMBIENT,
  BUILDINGS.SETTLER_RUIN,
]);

/**
 * Authoritative structural HP pool per building category; 0 means non-targetable nature/road tile.
 */
export function defaultMaxHpForBuilding(buildingId: number): number {
  if (NON_COMBAT_STRUCTURES.has(buildingId)) return 0;
  if (buildingId === BUILDINGS.MONUMENT) return 2500;
  if (buildingId === BUILDINGS.WAREHOUSE) return 600;
  if (buildingId === BUILDINGS.BARRIER) return 450;
  if (buildingId === BUILDINGS.COASTAL_BATTERY) return 420;
  if (buildingId === BUILDINGS.BARRACKS) return 320;
  if (buildingId === BUILDINGS.WOODEN_TOWER) return 260;
  if (buildingId === BUILDINGS.LOOKOUT || buildingId === BUILDINGS.SIGNAL_FIRE) return 200;
  if (
    buildingId === BUILDINGS.BOAT_BUILDER ||
    buildingId === BUILDINGS.STORAGE ||
    buildingId === BUILDINGS.MAIN_SQUARE ||
    buildingId === BUILDINGS.FIRE_STATION ||
    buildingId === BUILDINGS.DOCTOR ||
    buildingId === BUILDINGS.PAVILION ||
    buildingId === BUILDINGS.TAVERN ||
    buildingId === BUILDINGS.VILLAGE_SCHOOL ||
    buildingId === BUILDINGS.PUBLIC_BATH
  ) {
    return 240;
  }
  return 150;
}

function distanceToFootprint(px: number, py: number, b: BuildingInstanceData): number {
  const cx = Math.max(b.x, Math.min(px, b.x + b.sizeX - 1));
  const cy = Math.max(b.y, Math.min(py, b.y + b.sizeY - 1));
  return Math.hypot(px - cx, py - cy);
}

export interface CombatContext {
  tick: number;
  ships: Map<number, ShipEntity>;
  groundUnits?: Map<number, GroundUnitEntity>;
  buildings: ReadonlyMap<number, BuildingInstanceData>;
  diplomacy: DiplomacyManager;
  prng: SeededPRNG;
  armyStance?: import('../../shared/types').ArmyStance;
  getArmyStance?: (ownerId: number) => import('../../shared/types').ArmyStance;
  getWallet: (ownerId: number) => PlayerWallet | undefined;
  getBuildingDamageMultiplier?: (building: BuildingInstanceData) => number;
  getShipRepairMultiplier?: (building: BuildingInstanceData) => number;
  onBuildingDamaged?: (building: BuildingInstanceData) => void;
  onBuildingDestroyed?: (building: BuildingInstanceData) => void;
  onBuildingCaptured?: (building: BuildingInstanceData, attackerOwnerId: number) => void;
  onShipDestroyed?: (ship: ShipEntity, attackerOwnerId: number) => void;
  onGroundAutoAdvance?: (
    unit: GroundUnitEntity,
    targetX: number,
    targetY: number,
    targetUnitId?: number,
    targetBuildingId?: number,
  ) => void;
}

/**
 * Deterministic naval combat, coastal tower defense, cannonball ballistics,
 * ship destruction, flotsam drops/salvage, and shipyard auto-repair.
 */
export class CombatManager {
  readonly projectiles: SavedProjectileState[] = [];
  readonly flotsam: SavedFlotsamState[] = [];
  readonly towerCooldowns = new Map<number, number>();
  nextProjectileId = 1;
  nextFlotsamId = 1;

  private readonly repairCheckTicks = 16;

  clear(): void {
    this.projectiles.length = 0;
    this.flotsam.length = 0;
    this.towerCooldowns.clear();
    this.nextProjectileId = 1;
    this.nextFlotsamId = 1;
  }

  getProjectileViews(): ProjectileView[] {
    const out: ProjectileView[] = [];
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p) continue;
      const t = p.durationTicks > 0 ? Math.min(1, p.progress / p.durationTicks) : 1;
      const arcHeight = 4 * t * (1 - t) * Math.min(32, 10 + Math.hypot(p.targetX - p.startX, p.targetY - p.startY) * 2.5);
      out.push({ id: p.id, x: p.x, y: p.y, arcHeight });
    }
    return out;
  }

  getFlotsamViews(): FlotsamView[] {
    const out: FlotsamView[] = [];
    for (let i = 0; i < this.flotsam.length; i++) {
      const f = this.flotsam[i];
      if (!f) continue;
      out.push({ id: f.id, x: f.x, y: f.y, gold: f.gold, cargo: { ...f.cargo } });
    }
    return out;
  }

  exportProjectiles(): SavedProjectileState[] {
    return this.projectiles.map((p) => ({ ...p }));
  }

  exportFlotsam(): SavedFlotsamState[] {
    return this.flotsam.map((f) => ({ ...f, cargo: { ...f.cargo } }));
  }

  exportTowerCooldowns(): Array<{ buildingId: number; cooldown: number }> {
    const out: Array<{ buildingId: number; cooldown: number }> = [];
    for (const [buildingId, cooldown] of this.towerCooldowns) {
      if (cooldown > 0) out.push({ buildingId, cooldown });
    }
    return out;
  }

  restore(
    projectiles?: readonly SavedProjectileState[],
    flotsam?: readonly SavedFlotsamState[],
    towerCooldowns?: readonly { buildingId: number; cooldown: number }[],
    nextProjectileId = 1,
    nextFlotsamId = 1,
  ): void {
    this.clear();
    this.nextProjectileId = Math.max(1, nextProjectileId);
    this.nextFlotsamId = Math.max(1, nextFlotsamId);
    if (projectiles) {
      for (const p of projectiles) this.projectiles.push({ ...p });
    }
    if (flotsam) {
      for (const f of flotsam) this.flotsam.push({ ...f, cargo: { ...f.cargo } });
    }
    if (towerCooldowns) {
      for (const tc of towerCooldowns) this.towerCooldowns.set(tc.buildingId, tc.cooldown);
    }
  }

  step(ctx: CombatContext): boolean {
    let changed = false;

    // 1. Ship weapon firing checks
    for (const attacker of ctx.ships.values()) {
      if (attacker.onExpedition) continue;
      if (attacker.isFiringTicks > 0) {
        attacker.isFiringTicks--;
        if (attacker.isFiringTicks === 0) {
          attacker.actionCode =
            attacker.state === 'SAILING' ? UNIT_ACTION_CODE.MOVE : UNIT_ACTION_CODE.IDLE;
        }
      }
      if (attacker.attackCooldown > 0) {
        attacker.attackCooldown--;
        continue;
      }

      const weapon = getShipWeapon(attacker.unitTypeId);
      if (!weapon) continue;

      const shipDamage =
        attacker.equippedItemId === 'cannon_master'
          ? Math.round(weapon.damage * 1.25)
          : weapon.damage;

      const shipTarget = this.pickShipTarget(attacker, weapon.range, ctx);
      if (shipTarget) {
        this.spawnProjectile(attacker.ownerId, attacker.x, attacker.y, shipTarget, shipDamage);
      } else {
        const bTarget = this.pickBuildingTarget(attacker, weapon.range, ctx);
        if (!bTarget) continue;
        this.spawnBuildingProjectile(attacker.ownerId, attacker.x, attacker.y, bTarget, shipDamage);
      }
      attacker.attackCooldown = weapon.cooldown;
      attacker.isFiringTicks = 8;
      attacker.actionCode = UNIT_ACTION_CODE.WORK;
      changed = true;
    }

    // 2. Coastal defense towers & batteries (COASTAL_BATTERY, WOODEN_TOWER, LOOKOUT)
    for (const b of ctx.buildings.values()) {
      if (b.ownerId <= 0 || b.underConstruction) continue;
      const weapon = getBuildingWeapon(b.buildingId);
      if (!weapon) continue;

      const cd = this.towerCooldowns.get(b.id) ?? 0;
      if (cd > 0) {
        this.towerCooldowns.set(b.id, cd - 1);
        continue;
      }

      const bx = b.x + b.sizeX * 0.5 - 0.5;
      const by = b.y + b.sizeY * 0.5 - 0.5;
      const target = this.pickEnemyShipNear(b.ownerId, bx, by, weapon.range, ctx);
      if (!target) continue;

      const dmgMult = ctx.getBuildingDamageMultiplier?.(b) ?? 1.0;
      const effectiveDamage = Math.max(1, Math.round(weapon.damage * dmgMult));
      this.spawnProjectile(b.ownerId, bx, by, target, effectiveDamage);
      this.towerCooldowns.set(b.id, weapon.cooldown);
      changed = true;
    }

    // 3. Advance cannonball ballistics & resolve impacts/sinking
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p) continue;
      p.progress++;
      const t = p.durationTicks > 0 ? Math.min(1, p.progress / p.durationTicks) : 1;
      p.x = p.startX + (p.targetX - p.startX) * t;
      p.y = p.startY + (p.targetY - p.startY) * t;

      if (p.progress >= p.durationTicks) {
        this.resolveProjectileImpact(p, ctx);
        this.projectiles.splice(i, 1);
        changed = true;
      }
    }

    // 4. Flotsam TTL & salvage pickup
    for (let i = this.flotsam.length - 1; i >= 0; i--) {
      const f = this.flotsam[i];
      if (!f) continue;
      f.ttlTicks--;
      if (f.ttlTicks <= 0) {
        this.flotsam.splice(i, 1);
        changed = true;
        continue;
      }

      let collected = false;
      for (const ship of ctx.ships.values()) {
        if (!isHumanFaction(ship.ownerId) && !isAiFaction(ship.ownerId)) continue;
        if (Math.hypot(ship.x - f.x, ship.y - f.y) <= 2.2) {
          this.collectFlotsam(ship, f, ctx);
          this.flotsam.splice(i, 1);
          collected = true;
          changed = true;
          break;
        }
      }
      if (collected) continue;
    }

    // 5. Dockyard auto-repair near friendly BOAT_BUILDER
    if (ctx.tick % this.repairCheckTicks === 0) {
      if (this.stepShipyardAutoRepair(ctx)) changed = true;
    }

    // 6. Ground units (Swordsmen) movement & melee siege combat
    if (ctx.groundUnits && ctx.groundUnits.size > 0) {
      if (this.stepGroundUnits(ctx.groundUnits, ctx)) changed = true;
    }

    return changed;
  }

  private pickShipTarget(
    attacker: ShipEntity,
    range: number,
    ctx: CombatContext,
  ): ShipEntity | null {
    if (attacker.attackTargetShipId > 0) {
      const explicit = ctx.ships.get(attacker.attackTargetShipId);
      if (
        explicit &&
        ctx.diplomacy.areEnemies(attacker.ownerId, explicit.ownerId) &&
        Math.hypot(explicit.x - attacker.x, explicit.y - attacker.y) <= range
      ) {
        return explicit;
      }
    }
    return this.pickEnemyShipNear(attacker.ownerId, attacker.x, attacker.y, range, ctx);
  }

  private pickBuildingTarget(
    attacker: ShipEntity,
    range: number,
    ctx: CombatContext,
  ): BuildingInstanceData | null {
    if (attacker.attackTargetBuildingId > 0) {
      const explicit = ctx.buildings.get(attacker.attackTargetBuildingId);
      if (
        explicit &&
        explicit.ownerId > 0 &&
        (explicit.maxHp ?? 0) > 0 &&
        ctx.diplomacy.areEnemies(attacker.ownerId, explicit.ownerId) &&
        distanceToFootprint(attacker.x, attacker.y, explicit) <= range + 0.5
      ) {
        return explicit;
      }
    }
    if (attacker.unitTypeId !== UNITS.FRIGATE && attacker.unitTypeId !== UNITS.PIRATE_SHIP) {
      return null;
    }
    return this.pickEnemyBuildingNear(attacker.ownerId, attacker.x, attacker.y, range, ctx);
  }

  private pickEnemyBuildingNear(
    ownerId: number,
    ox: number,
    oy: number,
    range: number,
    ctx: CombatContext,
  ): BuildingInstanceData | null {
    let best: BuildingInstanceData | null = null;
    let bestScore = Infinity;
    for (const candidate of ctx.buildings.values()) {
      if (candidate.ownerId <= 0 || candidate.ownerId === ownerId) continue;
      if ((candidate.maxHp ?? 0) <= 0) continue;
      if (!ctx.diplomacy.areEnemies(ownerId, candidate.ownerId)) continue;
      const dist = distanceToFootprint(ox, oy, candidate);
      if (dist > range) continue;
      const priorityBias =
        candidate.buildingId === BUILDINGS.COASTAL_BATTERY || candidate.buildingId === BUILDINGS.WOODEN_TOWER
          ? 0
          : candidate.buildingId === BUILDINGS.WAREHOUSE
            ? 1.5
            : 3.0;
      const score = dist + priorityBias;
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    return best;
  }

  private pickEnemyShipNear(
    ownerId: number,
    ox: number,
    oy: number,
    range: number,
    ctx: CombatContext,
  ): ShipEntity | null {
    let best: ShipEntity | null = null;
    let bestDist = Infinity;
    for (const candidate of ctx.ships.values()) {
      if (candidate.ownerId === ownerId || candidate.onExpedition) continue;
      if (!ctx.diplomacy.areEnemies(ownerId, candidate.ownerId)) continue;
      const dist = Math.hypot(candidate.x - ox, candidate.y - oy);
      if (dist <= range && dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
    return best;
  }

  private spawnProjectile(
    sourceOwnerId: number,
    sx: number,
    sy: number,
    target: ShipEntity,
    damage: number,
  ): void {
    const dist = Math.hypot(target.x - sx, target.y - sy);
    const durationTicks = Math.max(4, Math.round(dist / 0.5));
    this.projectiles.push({
      id: this.nextProjectileId++,
      sourceOwnerId,
      targetShipId: target.id,
      targetKind: 'ship',
      startX: sx,
      startY: sy,
      x: sx,
      y: sy,
      targetX: target.x,
      targetY: target.y,
      progress: 0,
      durationTicks,
      damage,
    });
  }

  private spawnBuildingProjectile(
    sourceOwnerId: number,
    sx: number,
    sy: number,
    target: BuildingInstanceData,
    damage: number,
    fromGroundUnit = false,
  ): void {
    const tx = target.x + target.sizeX * 0.5 - 0.5;
    const ty = target.y + target.sizeY * 0.5 - 0.5;
    const dist = Math.hypot(tx - sx, ty - sy);
    const durationTicks = Math.max(4, Math.round(dist / 0.5));
    this.projectiles.push({
      id: this.nextProjectileId++,
      sourceOwnerId,
      targetShipId: 0,
      targetKind: 'building',
      targetBuildingId: target.id,
      ...(fromGroundUnit ? { fromGroundUnit: true } : {}),
      startX: sx,
      startY: sy,
      x: sx,
      y: sy,
      targetX: tx,
      targetY: ty,
      progress: 0,
      durationTicks,
      damage,
    });
  }

  private spawnUnitProjectile(
    sourceOwnerId: number,
    sx: number,
    sy: number,
    target: GroundUnitEntity,
    damage: number,
  ): void {
    const dist = Math.hypot(target.x - sx, target.y - sy);
    const durationTicks = Math.max(3, Math.round(dist / 0.85));
    this.projectiles.push({
      id: this.nextProjectileId++,
      sourceOwnerId,
      targetShipId: 0,
      targetKind: 'unit',
      targetUnitId: target.id,
      fromGroundUnit: true,
      startX: sx,
      startY: sy,
      x: sx,
      y: sy,
      targetX: target.x,
      targetY: target.y,
      progress: 0,
      durationTicks,
      damage,
    });
  }

  private resolveProjectileImpact(p: SavedProjectileState, ctx: CombatContext): void {
    if (p.targetKind === 'unit' && p.targetUnitId && ctx.groundUnits) {
      const targetUnit = ctx.groundUnits.get(p.targetUnitId);
      if (!targetUnit) return;
      targetUnit.hp = Math.max(0, targetUnit.hp - p.damage);
      if (targetUnit.hp <= 0) {
        ctx.groundUnits.delete(targetUnit.id);
        ctx.diplomacy.pushEvent(ctx.tick, `⚔ ${targetUnit.name} gefallen!`);
      }
      return;
    }

    if (p.targetKind === 'building' && p.targetBuildingId) {
      const building = ctx.buildings.get(p.targetBuildingId);
      if (!building) return;
      const maxHp = building.maxHp ?? defaultMaxHpForBuilding(building.buildingId);
      if (maxHp <= 0) return;
      const curHp = building.hp ?? maxHp;
      building.maxHp = maxHp;
      building.hp = Math.max(0, curHp - p.damage);
      if (
        p.fromGroundUnit &&
        building.buildingId === BUILDINGS.WAREHOUSE &&
        ctx.onBuildingCaptured &&
        building.hp <= Math.ceil(maxHp * 0.2)
      ) {
        ctx.onBuildingCaptured(building, p.sourceOwnerId);
      } else if (building.hp > 0) {
        ctx.onBuildingDamaged?.(building);
      } else {
        ctx.onBuildingDestroyed?.(building);
      }
      return;
    }

    const target = ctx.ships.get(p.targetShipId);
    if (!target) return;
    if (Math.hypot(target.x - p.targetX, target.y - p.targetY) > 3.5) return;

    target.hp = Math.max(0, target.hp - p.damage);
    if (target.hp > 0) return;

    // Sink ship and drop flotsam
    ctx.ships.delete(target.id);
    ctx.onShipDestroyed?.(target, p.sourceOwnerId);
    const cargoDrop: Record<number, number> = {
      [RES.BOARDS]: ctx.prng.nextInt(2, 5),
    };
    for (const [resId, amt] of target.cargo) {
      if (amt > 0) cargoDrop[resId] = (cargoDrop[resId] ?? 0) + amt;
    }

    this.flotsam.push({
      id: this.nextFlotsamId++,
      x: target.x,
      y: target.y,
      gold: ctx.prng.nextInt(40, 120),
      cargo: cargoDrop,
      ttlTicks: FLOTSAM_TTL_TICKS,
    });
    ctx.diplomacy.pushEvent(ctx.tick, `Versenkt: ${target.name}! Treibgut treibt auf See.`);
  }

  private collectFlotsam(ship: ShipEntity, crate: SavedFlotsamState, ctx: CombatContext): void {
    const wallet = ctx.getWallet(ship.ownerId);
    if (wallet && crate.gold > 0) wallet.gold += crate.gold;

    let totalGoods = 0;
    for (const [k, amt] of Object.entries(crate.cargo)) {
      const resId = Number.parseInt(k, 10);
      if (Number.isFinite(resId) && amt > 0) {
        totalGoods += ship.addCargo(resId, amt);
      }
    }
    if (isHumanFaction(ship.ownerId)) {
      ctx.diplomacy.pushEvent(
        ctx.tick,
        `${ship.name} birgt Treibgut (+${crate.gold} G, +${totalGoods}t Fracht)`,
      );
    }
  }

  private stepShipyardAutoRepair(ctx: CombatContext): boolean {
    let changed = false;
    for (const ship of ctx.ships.values()) {
      const effMaxHp = ship.getEffectiveMaxHp();
      if (ship.onExpedition || ship.hp >= effMaxHp || ship.state === 'SAILING') continue;
      if (!isHumanFaction(ship.ownerId) && !isAiFaction(ship.ownerId)) continue;
      for (const b of ctx.buildings.values()) {
        if (b.buildingId !== BUILDINGS.BOAT_BUILDER || b.ownerId !== ship.ownerId) continue;
        const bx = b.x + b.sizeX * 0.5 - 0.5;
        const by = b.y + b.sizeY * 0.5 - 0.5;
        if (Math.hypot(ship.x - bx, ship.y - by) <= 7.5) {
          const wallet = ctx.getWallet(ship.ownerId);
          if (wallet && wallet.gold >= 5) {
            wallet.gold -= 5;
            const repairMult = ctx.getShipRepairMultiplier?.(b) ?? 1.0;
            const heal = Math.max(1, Math.round(15 * repairMult));
            ship.hp = Math.min(effMaxHp, ship.hp + heal);
            changed = true;
          }
          break;
        }
      }
    }
    return changed;
  }

  private stepGroundUnits(
    groundUnits: Map<number, GroundUnitEntity>,
    ctx: CombatContext,
  ): boolean {
    let changed = false;

    for (const unit of groundUnits.values()) {
      if (unit.isAttackingTicks > 0) {
        unit.isAttackingTicks--;
        if (unit.isAttackingTicks === 0) {
          unit.actionCode = unit.state === 'MARCHING' ? UNIT_ACTION_CODE.MOVE : UNIT_ACTION_CODE.IDLE;
        }
      }

      if (unit.state === 'MARCHING') {
        const res = unit.advanceMovement();
        if (res === 'ARRIVED') changed = true;
      }

      if (unit.attackCooldown > 0) {
        unit.attackCooldown--;
        continue;
      }

      const isRanged =
        unit.unitTypeId === UNITS.MUSKETEER || unit.unitTypeId === UNITS.SIEGE_CANNON;
      const unitRange = unit.attackRange;

      // 1. Check enemy ground units in weapon range (melee or ranged musket)
      let enemyUnit: GroundUnitEntity | null = null;
      let bestDist = Infinity;
      if (unit.targetUnitId > 0) {
        const explicit = groundUnits.get(unit.targetUnitId);
        if (explicit && ctx.diplomacy.areEnemies(unit.ownerId, explicit.ownerId)) {
          const d = Math.hypot(explicit.x - unit.x, explicit.y - unit.y);
          if (d <= unitRange) enemyUnit = explicit;
        }
      }
      if (!enemyUnit) {
        for (const cand of groundUnits.values()) {
          if (cand.ownerId === unit.ownerId) continue;
          if (!ctx.diplomacy.areEnemies(unit.ownerId, cand.ownerId)) continue;
          const d = Math.hypot(cand.x - unit.x, cand.y - unit.y);
          if (d <= unitRange && d < bestDist) {
            bestDist = d;
            enemyUnit = cand;
          }
        }
      }

      if (enemyUnit) {
        if (isRanged) {
          this.spawnUnitProjectile(unit.ownerId, unit.x, unit.y, enemyUnit, unit.attackDamage);
        } else {
          enemyUnit.hp = Math.max(0, enemyUnit.hp - unit.attackDamage);
          if (enemyUnit.hp <= 0) {
            groundUnits.delete(enemyUnit.id);
            ctx.diplomacy.pushEvent(ctx.tick, `⚔ ${enemyUnit.name} gefallen!`);
          }
        }
        unit.attackCooldown = unit.attackCooldownTicks;
        unit.isAttackingTicks = 8;
        unit.actionCode = UNIT_ACTION_CODE.WORK;
        changed = true;
        continue;
      }

      // 2. Check explicit or adjacent enemy buildings in attack/siege range
      const buildingRange = isRanged ? unitRange : 1.85;
      const explicitBuildingRange = isRanged ? unitRange + 0.5 : 2.1;
      let targetBuilding: BuildingInstanceData | undefined;
      if (unit.targetBuildingId > 0) {
        const explicitB = ctx.buildings.get(unit.targetBuildingId);
        if (
          explicitB &&
          explicitB.ownerId > 0 &&
          (explicitB.maxHp ?? 0) > 0 &&
          ctx.diplomacy.areEnemies(unit.ownerId, explicitB.ownerId) &&
          distanceToFootprint(unit.x, unit.y, explicitB) <= explicitBuildingRange
        ) {
          targetBuilding = explicitB;
        }
      }
      if (!targetBuilding) {
        for (const b of ctx.buildings.values()) {
          if (b.ownerId <= 0 || b.ownerId === unit.ownerId || (b.maxHp ?? 0) <= 0) continue;
          if (!ctx.diplomacy.areEnemies(unit.ownerId, b.ownerId)) continue;
          if (distanceToFootprint(unit.x, unit.y, b) <= buildingRange) {
            targetBuilding = b;
            break;
          }
        }
      }

      if (targetBuilding) {
        if (isRanged) {
          this.spawnBuildingProjectile(
            unit.ownerId,
            unit.x,
            unit.y,
            targetBuilding,
            unit.buildingDamage,
            true,
          );
          unit.attackCooldown = unit.attackCooldownTicks + 2;
          unit.isAttackingTicks = 8;
          unit.actionCode = UNIT_ACTION_CODE.WORK;
          changed = true;
          continue;
        }
        const maxHp = targetBuilding.maxHp ?? defaultMaxHpForBuilding(targetBuilding.buildingId);
        const curHp = targetBuilding.hp ?? maxHp;
        targetBuilding.maxHp = maxHp;
        targetBuilding.hp = Math.max(0, curHp - 14);
        unit.attackCooldown = 20;
        unit.isAttackingTicks = 8;
        unit.actionCode = UNIT_ACTION_CODE.WORK;
        changed = true;
        if (
          targetBuilding.buildingId === BUILDINGS.WAREHOUSE &&
          ctx.onBuildingCaptured &&
          targetBuilding.hp <= Math.ceil(maxHp * 0.2)
        ) {
          unit.targetBuildingId = 0;
          ctx.onBuildingCaptured(targetBuilding, unit.ownerId);
        } else if (targetBuilding.hp > 0) {
          ctx.onBuildingDamaged?.(targetBuilding);
        } else {
          unit.targetBuildingId = 0;
          ctx.onBuildingDestroyed?.(targetBuilding);
        }
        continue;
      }

      // 3. Autonomous stance engagement (defend: intercept nearby enemies; attack: seek enemies & hostile structures)
      if (
        unit.state === 'IDLE' &&
        ctx.onGroundAutoAdvance &&
        ctx.tick % 16 === 0
      ) {
        const stance = isHumanFaction(unit.ownerId)
          ? (ctx.getArmyStance ? ctx.getArmyStance(unit.ownerId) : (ctx.armyStance ?? 'defend'))
          : 'defend';
        if (stance === 'hold') continue;

        const searchRadius = stance === 'attack' ? 38 : 10;
        let nearEnemy: GroundUnitEntity | null = null;
        let nearEnemyDist = searchRadius;
        for (const cand of groundUnits.values()) {
          if (cand.ownerId === unit.ownerId) continue;
          if (!ctx.diplomacy.areEnemies(unit.ownerId, cand.ownerId)) continue;
          const d = Math.hypot(cand.x - unit.x, cand.y - unit.y);
          if (d <= nearEnemyDist) {
            nearEnemyDist = d;
            nearEnemy = cand;
          }
        }
        if (nearEnemy) {
          ctx.onGroundAutoAdvance(unit, Math.round(nearEnemy.x), Math.round(nearEnemy.y), nearEnemy.id, undefined);
          continue;
        }

        if (stance === 'attack') {
          let nearB: BuildingInstanceData | null = null;
          let bestScore = Infinity;
          for (const b of ctx.buildings.values()) {
            if (b.ownerId <= 0 || b.ownerId === unit.ownerId || (b.maxHp ?? 0) <= 0) continue;
            if (!ctx.diplomacy.areEnemies(unit.ownerId, b.ownerId)) continue;
            const d = distanceToFootprint(unit.x, unit.y, b);
            if (d > searchRadius) continue;
            const priorityPenalty =
              b.buildingId === BUILDINGS.WOODEN_TOWER || b.buildingId === BUILDINGS.BARRACKS
                ? -6
                : b.buildingId === BUILDINGS.WAREHOUSE
                  ? -4
                  : 0;
            const score = d + priorityPenalty;
            if (score < bestScore) {
              bestScore = score;
              nearB = b;
            }
          }
          if (nearB) {
            ctx.onGroundAutoAdvance(
              unit,
              Math.floor(nearB.x + nearB.sizeX * 0.5),
              Math.floor(nearB.y + nearB.sizeY * 0.5),
              undefined,
              nearB.id,
            );
          }
        }
      }
    }

    return changed;
  }
}
