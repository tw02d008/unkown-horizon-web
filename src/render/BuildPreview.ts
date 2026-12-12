import { Container, Graphics, Sprite } from 'pixi.js';
import { ASSET_SCALE, BUILDINGS, FACTIONS, TIER, TILE_HALF_HEIGHT, TILE_HALF_WIDTH, type CameraRotation } from '../shared/constants';
import type { ActiveFireInfo, BuildingInstanceData, FlotsamView, GameData, GroundUnitSummary, ProjectileView, ShipSummary } from '../shared/types';
import type { AssetLoader } from './AssetLoader';
import type { InterpolatedProjectileSlot, InterpolatedUnitSlot } from './ViewSync';
import {
  footprintScreenCenter,
  getBuildingViewSpriteRotation,
  gridToScreen,
  type IsoPoint,
} from './iso/IsoMath';

export interface PreviewTileSpan {
  x: number;
  y: number;
  sizeX: number;
  sizeY: number;
  valid: boolean;
  rotation: number;
  radius: number;
  radiusColor?: number;
}

export interface RangeCircleSpec {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly radius: number;
  readonly color: number;
}

export function collectSameTypeRangeCircles(
  buildings: ReadonlyMap<number, BuildingInstanceData>,
  buildingId: number,
  ownerId: number,
  excludeId: number | null,
  radius: number,
  color: number,
): RangeCircleSpec[] {
  if (radius <= 0) return [];
  const out: RangeCircleSpec[] = [];
  for (const b of buildings.values()) {
    if (b.ownerId !== ownerId) continue;
    if (b.buildingId !== buildingId) continue;
    if (excludeId !== null && b.id === excludeId) continue;
    out.push({
      id: b.id,
      x: b.x,
      y: b.y,
      sizeX: b.sizeX,
      sizeY: b.sizeY,
      radius,
      color,
    });
  }
  return out;
}

export class BuildPreview {
  private readonly container: Container;
  private readonly rangeOverlayGfx = new Graphics();
  private readonly footprintGfx = new Graphics();
  private readonly pathGfx = new Graphics();
  private readonly selectionGfx = new Graphics();
  private readonly fireGfx = new Graphics();
  private readonly combatGfx = new Graphics();
  private readonly ghostSprite = new Sprite();
  private readonly assets: AssetLoader;
  private readonly gameData: GameData;
  private readonly tempPt: IsoPoint = { x: 0, y: 0 };
  private readonly p0: IsoPoint = { x: 0, y: 0 };
  private readonly p1: IsoPoint = { x: 0, y: 0 };
  private readonly p2: IsoPoint = { x: 0, y: 0 };
  private readonly p3: IsoPoint = { x: 0, y: 0 };
  private localPlayerId: number = FACTIONS.PLAYER;
  private readonly activeMapPings: Array<{ x: number; y: number; tint: number; createdAt: number }> = [];
  private lastCombatDrawMs = -1000;
  private lastCombatRot: CameraRotation = 45;
  private lastFireDrawMs = -1000;
  private fireGfxHasContent = false;
  private lastSelX: number | null = null;
  private lastSelY: number | null = null;
  private lastSelRot: CameraRotation = 45;
  private combatBuildingsCache: BuildingInstanceData[] = [];
  private combatBuildingsDirty = true;

  constructor(overlayLayer: Container, assets: AssetLoader, gameData: GameData) {
    this.container = overlayLayer;
    this.assets = assets;
    this.gameData = gameData;
    this.ghostSprite.alpha = 0.65;
    this.ghostSprite.visible = false;
    this.container.addChild(
      this.rangeOverlayGfx,
      this.footprintGfx,
      this.pathGfx,
      this.selectionGfx,
      this.fireGfx,
      this.combatGfx,
      this.ghostSprite,
    );
  }

  setLocalPlayerId(ownerId: number): void {
    this.localPlayerId = ownerId;
  }

  /** Marks the cached subset of warehouses / under-construction / damaged buildings dirty on STATE_DIFF. */
  invalidateCombatBuildings(): void {
    this.combatBuildingsDirty = true;
  }

  addMapPing(x: number, y: number, hexColor: string): void {
    const parsed = Number.parseInt(hexColor.replace(/^#/, ''), 16);
    const tint = Number.isFinite(parsed) ? parsed : 0xf4d35e;
    this.activeMapPings.push({ x, y, tint, createdAt: Date.now() });
    this.lastCombatDrawMs = -1000;
  }

  updateCombatVisuals(
    projectiles: readonly (ProjectileView | InterpolatedProjectileSlot)[],
    flotsam: readonly FlotsamView[],
    ships: readonly ShipSummary[],
    unitSlots: readonly InterpolatedUnitSlot[],
    buildings: ReadonlyMap<number, BuildingInstanceData> | null,
    camRotation: CameraRotation,
    elapsedMs: number,
    groundUnits: readonly GroundUnitSummary[] = [],
  ): void {
    // Throttle PixiJS Graphics re-tessellation: 30 FPS during active projectiles/pings, ~15 FPS otherwise
    const minIntervalMs = projectiles.length > 0 || this.activeMapPings.length > 0 ? 33 : 66;
    if (
      camRotation === this.lastCombatRot &&
      !this.combatBuildingsDirty &&
      elapsedMs - this.lastCombatDrawMs < minIntervalMs
    ) {
      return;
    }
    this.lastCombatDrawMs = elapsedMs;
    this.lastCombatRot = camRotation;
    if (this.combatBuildingsDirty) {
      this.combatBuildingsDirty = false;
      this.combatBuildingsCache.length = 0;
      if (buildings) {
        for (const b of buildings.values()) {
          if (
            b.underConstruction ||
            (b.buildingId === BUILDINGS.WAREHOUSE && b.ownerId > 0) ||
            (b.maxHp && b.maxHp > 0 && b.hp !== undefined && b.hp < b.maxHp)
          ) {
            this.combatBuildingsCache.push(b);
          }
        }
      }
    }
    this.combatGfx.clear();

    for (let i = 0; i < flotsam.length; i++) {
      const f = flotsam[i];
      if (!f) continue;
      gridToScreen(f.x, f.y, camRotation, this.tempPt);
      const bob = Math.sin(elapsedMs * 0.005 + f.id) * 2.5 * ASSET_SCALE;
      const boxW = 12 * ASSET_SCALE;
      const boxH = 8 * ASSET_SCALE;
      this.combatGfx
        .rect(this.tempPt.x - boxW * 0.5, this.tempPt.y - boxH * 0.5 + bob, boxW, boxH)
        .fill({ color: 0xa16207, alpha: 0.95 })
        .stroke({ width: 1.5 * ASSET_SCALE, color: 0xfde047, alpha: 0.9 });
    }

    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!p) continue;
      const px = 'interpX' in p ? p.interpX : p.x;
      const py = 'interpY' in p ? p.interpY : p.y;
      const rawArc = 'interpArc' in p ? p.interpArc : p.arcHeight;
      gridToScreen(px, py, camRotation, this.tempPt);
      const arc = rawArc * ASSET_SCALE;
      this.combatGfx
        .ellipse(this.tempPt.x, this.tempPt.y + 2 * ASSET_SCALE, 4 * ASSET_SCALE, 2 * ASSET_SCALE)
        .fill({ color: 0x0f172a, alpha: 0.45 })
        .circle(this.tempPt.x, this.tempPt.y - arc, 3.5 * ASSET_SCALE)
        .fill({ color: 0x1e293b, alpha: 1 })
        .circle(this.tempPt.x - ASSET_SCALE, this.tempPt.y - arc - ASSET_SCALE, 1.5 * ASSET_SCALE)
        .fill({ color: 0xfbbf24, alpha: 0.9 });
    }

    // Active player trade route lines on the main map (animated dashed sea lanes)
    if (buildings) {
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i];
        if (!s || s.ownerId !== this.localPlayerId || !s.tradeRoute?.enabled || s.tradeRoute.stops.length < 2) {
          continue;
        }
        const stops = s.tradeRoute.stops;
        for (let k = 0; k < stops.length; k++) {
          const stopA = stops[k]!;
          const stopB = stops[(k + 1) % stops.length]!;
          const bA = buildings.get(stopA.warehouseId);
          const bB = buildings.get(stopB.warehouseId);
          if (!bA || !bB) continue;
          footprintScreenCenter(bA.x, bA.y, bA.sizeX, bA.sizeY, camRotation, this.p0);
          footprintScreenCenter(bB.x, bB.y, bB.sizeX, bB.sizeY, camRotation, this.p1);
          const dx = this.p1.x - this.p0.x;
          const dy = this.p1.y - this.p0.y;
          const len = Math.hypot(dx, dy);
          if (len < 12) continue;
          const dashLen = 14 * ASSET_SCALE;
          const gapLen = 12 * ASSET_SCALE;
          const step = dashLen + gapLen;
          const phase = ((elapsedMs * 0.032) % step);
          const ux = dx / len;
          const uy = dy / len;
          for (let d = phase; d < len; d += step) {
            const dEnd = Math.min(len, d + dashLen);
            this.combatGfx
              .moveTo(this.p0.x + ux * d, this.p0.y + uy * d)
              .lineTo(this.p0.x + ux * dEnd, this.p0.y + uy * dEnd)
              .stroke({ width: 2.2 * ASSET_SCALE, color: 0xf4d35e, alpha: 0.62 });
          }
          // Stop ring at Kontor A
          this.combatGfx
            .ellipse(this.p0.x, this.p0.y, 12 * ASSET_SCALE, 6 * ASSET_SCALE)
            .stroke({ width: 1.8 * ASSET_SCALE, color: 0x38bdf8, alpha: 0.72 });
        }
      }
    }

    // Crisp faction pennant flags on ships (plus HP bars when damaged or rival)
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s || s.onExpedition) continue;
      let sx = s.x;
      let sy = s.y;
      for (let j = 0; j < unitSlots.length; j++) {
        const slot = unitSlots[j];
        if (slot && slot.id === s.id) {
          sx = slot.interpX;
          sy = slot.interpY;
          break;
        }
      }
      gridToScreen(sx, sy, camRotation, this.tempPt);
      const flagCol =
        s.ownerId === FACTIONS.PIRATES
          ? 0xef4444
          : s.ownerId === FACTIONS.FREE_TRADER
            ? 0xfacc15
            : s.ownerId === FACTIONS.AI_OPPONENT
              ? 0xc084fc
              : s.ownerId === FACTIONS.AI_OPPONENT_2
                ? 0xfb923c
                : s.ownerId === FACTIONS.PLAYER_2
                  ? 0x34d399
                  : s.ownerId === FACTIONS.PLAYER_3
                    ? 0xfbbf24
                    : s.ownerId === FACTIONS.PLAYER_4
                      ? 0xfb7185
                      : 0x38bdf8;
      // Tiny fluttering pennant above ship mast
      const wave = Math.sin(elapsedMs * 0.008 + s.id) * 1.6 * ASSET_SCALE;
      const fx = this.tempPt.x + 2 * ASSET_SCALE;
      const fy = this.tempPt.y - 36 * ASSET_SCALE;
      this.combatGfx
        .moveTo(fx, fy + 6 * ASSET_SCALE)
        .lineTo(fx, fy)
        .stroke({ width: 1.2 * ASSET_SCALE, color: 0xf8fafc, alpha: 0.85 })
        .poly([
          fx,
          fy,
          fx + 9 * ASSET_SCALE,
          fy + 2.2 * ASSET_SCALE + wave,
          fx,
          fy + 4.8 * ASSET_SCALE,
        ])
        .fill({ color: flagCol, alpha: 0.94 });

      if (s.hp >= s.maxHp && (s.ownerId === this.localPlayerId || s.ownerId === FACTIONS.FREE_TRADER)) {
        // Still draw embarked soldier pips for player transport ships even at full HP
        const embarkedFull = s.embarkedCount ?? 0;
        if (embarkedFull > 0) {
          const pipGap = 6 * ASSET_SCALE;
          const startX = this.tempPt.x - ((embarkedFull - 1) * pipGap) * 0.5;
          for (let p = 0; p < embarkedFull; p++) {
            this.combatGfx
              .circle(startX + p * pipGap, this.tempPt.y - 46 * ASSET_SCALE, 2.5 * ASSET_SCALE)
              .fill({ color: 0x38bdf8, alpha: 0.95 })
              .stroke({ width: 1 * ASSET_SCALE, color: 0x0f172a, alpha: 0.9 });
          }
        }
        continue;
      }

      const ratio = s.maxHp > 0 ? Math.max(0, Math.min(1, s.hp / s.maxHp)) : 0;
      const fillCol = s.ownerId === this.localPlayerId ? 0x22c55e : flagCol;
      this.drawHpBar(this.tempPt.x, this.tempPt.y - 44 * ASSET_SCALE, 32 * ASSET_SCALE, ratio, fillCol);
      const embarked = s.embarkedCount ?? 0;
      if (embarked > 0) {
        const pipGap = 6 * ASSET_SCALE;
        const startX = this.tempPt.x - ((embarked - 1) * pipGap) * 0.5;
        for (let p = 0; p < embarked; p++) {
          this.combatGfx
            .circle(startX + p * pipGap, this.tempPt.y - 52 * ASSET_SCALE, 2.5 * ASSET_SCALE)
            .fill({ color: 0x38bdf8, alpha: 0.95 })
            .stroke({ width: 1 * ASSET_SCALE, color: 0x0f172a, alpha: 0.9 });
        }
      }
    }

    for (let i = 0; i < this.combatBuildingsCache.length; i++) {
      const b = this.combatBuildingsCache[i]!;
      if (b.underConstruction) {
        this.drawIsoRect(this.combatGfx, b.x, b.y, b.sizeX, b.sizeY, camRotation, 0xf59e0b, 0.2);
        footprintScreenCenter(b.x, b.y, b.sizeX, b.sizeY, camRotation, this.tempPt);
        const prog = Math.max(0.05, Math.min(1, b.constructionProgress ?? 0));
        this.drawHpBar(this.tempPt.x, this.tempPt.y - 36 * ASSET_SCALE, 40 * ASSET_SCALE, prog, 0xf4d35e);
        continue;
      }
      // Faction pennant on Kontor / Warehouse roofs
      if (b.buildingId === BUILDINGS.WAREHOUSE && b.ownerId > 0) {
        footprintScreenCenter(b.x, b.y, b.sizeX, b.sizeY, camRotation, this.tempPt);
        const wfCol =
          b.ownerId === FACTIONS.PIRATES
            ? 0xef4444
            : b.ownerId === FACTIONS.AI_OPPONENT
              ? 0xc084fc
              : b.ownerId === FACTIONS.AI_OPPONENT_2
                ? 0xfb923c
                : b.ownerId === FACTIONS.PLAYER_2
                  ? 0x34d399
                  : b.ownerId === FACTIONS.PLAYER_3
                    ? 0xfbbf24
                    : b.ownerId === FACTIONS.PLAYER_4
                      ? 0xfb7185
                      : 0x38bdf8;
        const wave = Math.sin(elapsedMs * 0.006 + b.id) * 1.8 * ASSET_SCALE;
        const fx = this.tempPt.x;
        const fy = this.tempPt.y - 46 * ASSET_SCALE;
        this.combatGfx
          .moveTo(fx, fy + 10 * ASSET_SCALE)
          .lineTo(fx, fy)
          .stroke({ width: 1.5 * ASSET_SCALE, color: 0xf8fafc, alpha: 0.9 })
          .poly([
            fx,
            fy,
            fx + 12 * ASSET_SCALE,
            fy + 3 * ASSET_SCALE + wave,
            fx,
            fy + 6 * ASSET_SCALE,
          ])
          .fill({ color: wfCol, alpha: 0.95 });
      }
      if (!b.maxHp || b.maxHp <= 0 || b.hp === undefined || b.hp >= b.maxHp) continue;
      footprintScreenCenter(b.x, b.y, b.sizeX, b.sizeY, camRotation, this.tempPt);
      const ratio = Math.max(0, Math.min(1, b.hp / b.maxHp));
      const fillCol =
        b.ownerId === FACTIONS.PIRATES
          ? 0xef4444
          : b.ownerId === FACTIONS.AI_OPPONENT
            ? 0xc084fc
            : b.ownerId === FACTIONS.AI_OPPONENT_2
              ? 0xfb923c
              : b.ownerId === this.localPlayerId
                ? 0x22c55e
                : 0xf59e0b;
      this.drawHpBar(this.tempPt.x, this.tempPt.y - 38 * ASSET_SCALE, 36 * ASSET_SCALE, ratio, fillCol);
    }

    for (let i = 0; i < groundUnits.length; i++) {
      const gu = groundUnits[i];
      if (!gu) continue;
      let gx = gu.x;
      let gy = gu.y;
      for (let j = 0; j < unitSlots.length; j++) {
        const slot = unitSlots[j];
        if (slot && slot.id === gu.id) {
          gx = slot.interpX;
          gy = slot.interpY;
          break;
        }
      }
      gridToScreen(gx, gy, camRotation, this.tempPt);
      const ratio = gu.maxHp > 0 ? Math.max(0, Math.min(1, gu.hp / gu.maxHp)) : 0;
      const fillCol = gu.ownerId === this.localPlayerId ? 0x38bdf8 : 0xef4444;
      this.drawHpBar(this.tempPt.x, this.tempPt.y - 34 * ASSET_SCALE, 24 * ASSET_SCALE, ratio, fillCol);
    }

    // Pulsing multiplayer map ping rings
    if (this.activeMapPings.length > 0) {
      const now = Date.now();
      for (let i = this.activeMapPings.length - 1; i >= 0; i--) {
        const ping = this.activeMapPings[i]!;
        const age = now - ping.createdAt;
        if (age > 6500) {
          this.activeMapPings.splice(i, 1);
          continue;
        }
        const phase = (age % 1300) / 1300;
        const r = (10 + phase * 36) * ASSET_SCALE;
        const alpha = (1 - phase) * 0.9;
        gridToScreen(ping.x, ping.y, camRotation, this.tempPt);
        this.combatGfx
          .ellipse(this.tempPt.x, this.tempPt.y, r, r * 0.5)
          .stroke({ width: 2.5 * ASSET_SCALE, color: ping.tint, alpha })
          .circle(this.tempPt.x, this.tempPt.y, 4 * ASSET_SCALE)
          .fill({ color: ping.tint, alpha: 0.95 });
      }
    }
  }

  private drawHpBar(cx: number, topY: number, width: number, ratio: number, fillCol: number): void {
    const barX = cx - width * 0.5;
    const h = 4 * ASSET_SCALE;
    const pad = ASSET_SCALE;
    this.combatGfx
      .rect(barX - pad, topY - pad, width + pad * 2, h + pad * 2)
      .fill({ color: 0x0f172a, alpha: 0.85 })
      .rect(barX, topY, width * ratio, h)
      .fill({ color: fillCol, alpha: 0.95 });
  }

  updateDisasterOverlays(
    fires: readonly ActiveFireInfo[],
    plagues: readonly ActiveFireInfo[],
    camRotation: CameraRotation,
    elapsedMs: number,
  ): void {
    if (fires.length === 0 && plagues.length === 0) {
      if (this.fireGfxHasContent) {
        this.fireGfx.clear();
        this.fireGfxHasContent = false;
      }
      return;
    }
    if (elapsedMs - this.lastFireDrawMs < 66) return;
    this.lastFireDrawMs = elapsedMs;
    this.fireGfxHasContent = true;
    this.fireGfx.clear();

    const pulse = 0.42 + 0.18 * Math.sin(elapsedMs * 0.0045);
    for (let i = 0; i < fires.length; i++) {
      const f = fires[i];
      if (!f) continue;
      this.drawIsoRect(this.fireGfx, f.x, f.y, f.sizeX, f.sizeY, camRotation, 0xff5500, pulse);
      footprintScreenCenter(f.x, f.y, f.sizeX, f.sizeY, camRotation, this.tempPt);
      this.fireGfx
        .circle(this.tempPt.x, this.tempPt.y - (26 + Math.sin(elapsedMs * 0.006 + i) * 3) * ASSET_SCALE, 12 * ASSET_SCALE)
        .fill({ color: 0xff9900, alpha: 0.78 })
        .circle(this.tempPt.x, this.tempPt.y - 24 * ASSET_SCALE, 6 * ASSET_SCALE)
        .fill({ color: 0xffe066, alpha: 0.9 });
    }

    for (let i = 0; i < plagues.length; i++) {
      const p = plagues[i];
      if (!p) continue;
      this.drawIsoRect(this.fireGfx, p.x, p.y, p.sizeX, p.sizeY, camRotation, 0x65a30d, pulse * 0.85);
      footprintScreenCenter(p.x, p.y, p.sizeX, p.sizeY, camRotation, this.tempPt);
      const floatY = Math.sin(elapsedMs * 0.008 + i) * 4 * ASSET_SCALE;
      this.fireGfx
        .circle(this.tempPt.x - 5 * ASSET_SCALE, this.tempPt.y - 24 * ASSET_SCALE + floatY, 7 * ASSET_SCALE)
        .fill({ color: 0x84cc16, alpha: 0.72 })
        .circle(this.tempPt.x + 6 * ASSET_SCALE, this.tempPt.y - 30 * ASSET_SCALE - floatY * 0.7, 5 * ASSET_SCALE)
        .fill({ color: 0xbef264, alpha: 0.85 });
    }
  }

  updateSelectedShipRing(x: number | null, y: number | null, camRotation: CameraRotation): void {
    const unchanged =
      camRotation === this.lastSelRot &&
      ((x === null && this.lastSelX === null) ||
        (x !== null &&
          y !== null &&
          this.lastSelX !== null &&
          this.lastSelY !== null &&
          Math.abs(x - this.lastSelX) < 0.04 &&
          Math.abs(y - this.lastSelY) < 0.04));
    if (unchanged) return;
    this.lastSelX = x;
    this.lastSelY = y;
    this.lastSelRot = camRotation;
    this.selectionGfx.clear();
    if (x === null || y === null) return;
    gridToScreen(x, y, camRotation, this.tempPt);
    this.selectionGfx
      .ellipse(this.tempPt.x, this.tempPt.y, 44 * ASSET_SCALE, 22 * ASSET_SCALE)
      .stroke({ width: 2.5 * ASSET_SCALE, color: 0xf4d35e, alpha: 0.9 });
  }

  clearRangeOverlays(): void {
    this.rangeOverlayGfx.clear();
  }

  updateSelectionAndSiblingRanges(
    selectedBuilding: BuildingInstanceData | null,
    primaryRadius: { radius: number; color: number } | null,
    siblings: readonly RangeCircleSpec[],
    camRotation: CameraRotation,
  ): void {
    this.rangeOverlayGfx.clear();

    // 1. Draw same-type sibling circles in soft dashed style for overlap planning
    for (let i = 0; i < siblings.length; i++) {
      const s = siblings[i];
      if (!s || s.radius <= 0) continue;
      footprintScreenCenter(s.x, s.y, s.sizeX, s.sizeY, camRotation, this.tempPt);
      const rx = s.radius * TILE_HALF_WIDTH;
      const ry = s.radius * TILE_HALF_HEIGHT;
      this.rangeOverlayGfx.ellipse(this.tempPt.x, this.tempPt.y, rx, ry).fill({
        color: s.color,
        alpha: 0.045,
      });
      this.drawDashedIsoEllipse(this.rangeOverlayGfx, this.tempPt.x, this.tempPt.y, rx, ry, s.color, 0.58);
      this.drawIsoRect(this.rangeOverlayGfx, s.x, s.y, s.sizeX, s.sizeY, camRotation, s.color, 0.08);
    }

    // 2. Draw primary selected building footprint highlight & crisp solid range circle
    if (selectedBuilding) {
      const accent = primaryRadius?.color ?? 0xf4d35e;
      if (primaryRadius && primaryRadius.radius > 0) {
        footprintScreenCenter(
          selectedBuilding.x,
          selectedBuilding.y,
          selectedBuilding.sizeX,
          selectedBuilding.sizeY,
          camRotation,
          this.tempPt,
        );
        const rx = primaryRadius.radius * TILE_HALF_WIDTH;
        const ry = primaryRadius.radius * TILE_HALF_HEIGHT;
        this.rangeOverlayGfx
          .ellipse(this.tempPt.x, this.tempPt.y, rx, ry)
          .fill({ color: accent, alpha: 0.095 })
          .stroke({ width: 2.3 * ASSET_SCALE, color: accent, alpha: 0.92 });
      }
      this.drawIsoRect(
        this.rangeOverlayGfx,
        selectedBuilding.x,
        selectedBuilding.y,
        selectedBuilding.sizeX,
        selectedBuilding.sizeY,
        camRotation,
        accent,
        0.2,
      );
    }
  }

  private drawDashedIsoEllipse(
    gfx: Graphics,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    color: number,
    alpha: number,
  ): void {
    const dashes = 32;
    const step = (Math.PI * 2) / dashes;
    const dashArc = step * 0.56;
    for (let i = 0; i < dashes; i++) {
      const a0 = i * step;
      const a1 = a0 + dashArc;
      const am = (a0 + a1) * 0.5;
      gfx
        .moveTo(cx + Math.cos(a0) * rx, cy + Math.sin(a0) * ry)
        .lineTo(cx + Math.cos(am) * rx, cy + Math.sin(am) * ry)
        .lineTo(cx + Math.cos(a1) * rx, cy + Math.sin(a1) * ry);
    }
    gfx.stroke({ width: 1.5 * ASSET_SCALE, color, alpha });
  }

  clearHover(): void {
    this.footprintGfx.clear();
    this.ghostSprite.visible = false;
  }

  clearPath(): void {
    this.pathGfx.clear();
  }

  showSingleBuilding(
    buildingId: number,
    span: PreviewTileSpan,
    camRotation: CameraRotation,
  ): void {
    this.footprintGfx.clear();
    const color = span.valid ? 0x44dd66 : 0xee4444;
    this.drawIsoRect(this.footprintGfx, span.x, span.y, span.sizeX, span.sizeY, camRotation, color, 0.25);

    if (span.radius > 0) {
      const rCol = span.radiusColor ?? 0xf4d35e;
      footprintScreenCenter(span.x, span.y, span.sizeX, span.sizeY, camRotation, this.tempPt);
      this.footprintGfx
        .ellipse(this.tempPt.x, this.tempPt.y, span.radius * TILE_HALF_WIDTH, span.radius * TILE_HALF_HEIGHT)
        .fill({ color: rCol, alpha: 0.06 })
        .stroke({ width: 1.8 * ASSET_SCALE, color: rCol, alpha: 0.72 });
    }

    const def = this.gameData.buildings[buildingId];
    const setId =
      (def ? def.actionsets[def.tier]?.[0]?.setId : undefined) ??
      def?.actionsets[TIER.SAILORS]?.[0]?.setId ??
      (def ? Object.values(def.actionsets)[0]?.[0]?.setId : undefined);
    if (setId) {
      const viewRot = getBuildingViewSpriteRotation(span.rotation, camRotation);
      const tex = this.assets.resolveActionTexture(
        this.gameData.actionSetIndex,
        setId,
        ['idle', 'single'],
        viewRot,
      );
      if (tex) {
        footprintScreenCenter(span.x, span.y, span.sizeX, span.sizeY, camRotation, this.tempPt);
        this.ghostSprite.texture = tex;
        this.ghostSprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        this.ghostSprite.position.set(this.tempPt.x, this.tempPt.y);
        this.ghostSprite.tint = span.valid ? 0xb8ffcc : 0xff8888;
        this.ghostSprite.visible = true;
        return;
      }
    }
    this.ghostSprite.visible = false;
  }

  showRoadLine(
    tiles: readonly [number, number][],
    valid: boolean,
    camRotation: CameraRotation,
  ): void {
    this.footprintGfx.clear();
    this.ghostSprite.visible = false;
    const color = valid ? 0x44dd66 : 0xee4444;
    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i];
      if (tile) {
        this.drawIsoRect(this.footprintGfx, tile[0], tile[1], 1, 1, camRotation, color, 0.32);
      }
    }
  }

  showDemolishCursor(gx: number, gy: number, hasTarget: boolean, camRotation: CameraRotation): void {
    this.footprintGfx.clear();
    this.ghostSprite.visible = false;
    const color = hasTarget ? 0xff9f1c : 0x8d99ae;
    this.drawIsoRect(this.footprintGfx, gx, gy, 1, 1, camRotation, color, 0.35);
  }

  showRoadPath(path: readonly [number, number][] | null, camRotation: CameraRotation): void {
    this.pathGfx.clear();
    if (!path || path.length === 0) return;

    for (let i = 0; i < path.length; i++) {
      const pt = path[i];
      if (!pt) continue;
      this.drawIsoRect(this.pathGfx, pt[0], pt[1], 1, 1, camRotation, 0x00e5ff, 0.3);
    }

    const first = path[0];
    if (!first) return;
    gridToScreen(first[0], first[1], camRotation, this.tempPt);
    this.pathGfx.moveTo(this.tempPt.x, this.tempPt.y);
    for (let i = 1; i < path.length; i++) {
      const pt = path[i];
      if (!pt) continue;
      gridToScreen(pt[0], pt[1], camRotation, this.tempPt);
      this.pathGfx.lineTo(this.tempPt.x, this.tempPt.y);
    }
    this.pathGfx.stroke({ width: 3, color: 0x00e5ff, alpha: 0.95 });
  }

  private drawIsoRect(
    gfx: Graphics,
    gx: number,
    gy: number,
    w: number,
    h: number,
    camRotation: CameraRotation,
    color: number,
    fillAlpha: number,
  ): void {
    gridToScreen(gx - 0.5, gy - 0.5, camRotation, this.p0);
    gridToScreen(gx + w - 0.5, gy - 0.5, camRotation, this.p1);
    gridToScreen(gx + w - 0.5, gy + h - 0.5, camRotation, this.p2);
    gridToScreen(gx - 0.5, gy + h - 0.5, camRotation, this.p3);

    gfx
      .poly([
        this.p0.x,
        this.p0.y,
        this.p1.x,
        this.p1.y,
        this.p2.x,
        this.p2.y,
        this.p3.x,
        this.p3.y,
      ])
      .fill({ color, alpha: fillAlpha })
      .stroke({ width: 2, color, alpha: 0.9 });
  }
}

export function getPreviewBuildingAction(buildingId: number): string {
  return buildingId === BUILDINGS.TRAIL || buildingId === BUILDINGS.GRAVEL_PATH ? 'single' : 'idle';
}
