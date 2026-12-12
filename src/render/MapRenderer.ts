import type { CompositeTilemap } from '@pixi/tilemap';
import { Sprite, type Texture } from 'pixi.js';
import {
  ASSET_SCALE,
  BUILDINGS,
  FACTIONS,
  GROUND_ID,
  UNIT_ACTION_CODE,
  UNITS,
  type CameraRotation,
} from '../shared/constants';
import type { FogOfWarGrid } from '../shared/fogOfWar';
import type { AnimSequence, BuildingInstanceData, GameData, MapData, MapTileTuple } from '../shared/types';
import type { AssetLoader } from './AssetLoader';
import type { InterpolatedUnitSlot } from './ViewSync';
import { DepthSorter, type DepthSortable } from './iso/DepthSort';
import {
  footprintScreenCenter,
  footprintToViewBounds,
  getBuildingViewSpriteRotation,
  getViewSpriteRotation,
  gridToScreen,
  rotateGridToView,
  type IsoPoint,
} from './iso/IsoMath';
import type { RenderLayers } from './layers/Layers';

const OCEAN_PADDING = 20;
const MEGA_WATER_STEP = 10;

const CROP_FIELD_BUILDINGS = new Set<number>([
  BUILDINGS.POTATO_FIELD,
  BUILDINGS.SUGARCANE_FIELD,
  BUILDINGS.TOBACCO_FIELD,
  BUILDINGS.HERBARY,
  BUILDINGS.CORN_FIELD,
  BUILDINGS.SPICE_FIELD,
  BUILDINGS.COCOA_FIELD,
  BUILDINGS.VINEYARD,
  BUILDINGS.HOP_FIELD,
]);

export interface BuildingAnimationSpec {
  readonly preferredActions: readonly string[];
  readonly animate: boolean;
  readonly speedMultiplier: number;
  readonly minDurationMs: number;
  readonly durationScale: number;
  readonly restFraction: number;
  readonly multiPause: boolean;
  readonly tempoJitter: number;
}

const FROZEN_ANIM_SPEC: BuildingAnimationSpec = {
  preferredActions: ['idle', 'idle_full'],
  animate: false,
  speedMultiplier: 0,
  minDurationMs: 5000,
  durationScale: 1,
  restFraction: 0,
  multiPause: false,
  tempoJitter: 0,
};

/**
 * Determines which action sequence, natural tempo, and organic per-building variation
 * a building should visually play.
 * - All animations always play forward (animals/people never walk backward).
 * - Paused or under-construction buildings freeze cleanly on static `idle`.
 * - Windmills turn gracefully (~3.5s/rev while grinding, ~5.8s/rev in the coastal breeze).
 * - Animal pastures (sheep, cattle, pigs) graze calmly at ~11-14 FPS with two variable
 *   per-cycle grazing pauses and individual tempo/phase offsets so neighboring farms look distinct.
 * - Signal fires flicker smoothly (~1.3s loop -> ~8-12 FPS, neither strobing nor choppy).
 * - Workshops stay smooth (>=8 FPS) while slow multi-stage sprites (smeltery, charcoal, crops)
 *   honor their long original `tm_*` durations.
 */
export function resolveBuildingAnimationSpec(b: BuildingInstanceData): BuildingAnimationSpec {
  if (b.underConstruction || b.paused) {
    return FROZEN_ANIM_SPEC;
  }
  if (b.buildingId === BUILDINGS.WINDMILL) {
    return {
      preferredActions: ['work', 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: b.action === 'work' ? 1.0 : 0.6,
      minDurationMs: 3500,
      durationScale: 1.75,
      restFraction: 0,
      multiPause: false,
      tempoJitter: 0.12,
    };
  }
  if (b.buildingId === BUILDINGS.PASTURE) {
    return {
      preferredActions: ['work', 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: b.action === 'work' ? 1.0 : 0.85,
      minDurationMs: 20000,
      durationScale: 2.0,
      restFraction: 0.28,
      multiPause: true,
      tempoJitter: 0.22,
    };
  }
  if (b.buildingId === BUILDINGS.CATTLE_RUN) {
    return {
      preferredActions: ['work', 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: b.action === 'work' ? 1.0 : 0.85,
      minDurationMs: 16000,
      durationScale: 2.6,
      restFraction: 0.3,
      multiPause: true,
      tempoJitter: 0.22,
    };
  }
  if (b.buildingId === BUILDINGS.PIGSTY) {
    return {
      preferredActions: ['work', 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: b.action === 'work' ? 1.0 : 0.85,
      minDurationMs: 10000,
      durationScale: 2.5,
      restFraction: 0.26,
      multiPause: true,
      tempoJitter: 0.2,
    };
  }
  if (b.buildingId === BUILDINGS.SIGNAL_FIRE) {
    return {
      preferredActions: [b.action, 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: 1.0,
      minDurationMs: 1200,
      durationScale: 0.92,
      restFraction: 0,
      multiPause: false,
      tempoJitter: 0.12,
    };
  }
  if (b.buildingId === BUILDINGS.MAIN_SQUARE) {
    return {
      preferredActions: ['work', 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: 1.0,
      minDurationMs: 2200,
      durationScale: 2.2,
      restFraction: 0.16,
      multiPause: false,
      tempoJitter: 0.15,
    };
  }
  if (b.buildingId === BUILDINGS.RESIDENTIAL) {
    return {
      preferredActions: [b.action, 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: 1.0,
      minDurationMs: 2400,
      durationScale: 2.4,
      restFraction: 0.28,
      multiPause: false,
      tempoJitter: 0.2,
    };
  }
  if (b.buildingId === BUILDINGS.ALVEARIES) {
    return {
      preferredActions: [b.action, 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: 1.0,
      minDurationMs: 2400,
      durationScale: 1.2,
      restFraction: 0.12,
      multiPause: false,
      tempoJitter: 0.16,
    };
  }
  if (CROP_FIELD_BUILDINGS.has(b.buildingId)) {
    return {
      preferredActions: [b.action, 'idle', 'idle_full'],
      animate: true,
      speedMultiplier: 1.0,
      minDurationMs: 30000,
      durationScale: 1.0,
      restFraction: 0,
      multiPause: false,
      tempoJitter: 0.15,
    };
  }
  return {
    preferredActions: [b.action, 'idle', 'idle_full'],
    animate: true,
    speedMultiplier: 1.0,
    minDurationMs: 1000,
    durationScale: 1.15,
    restFraction: 0,
    multiPause: false,
    tempoJitter: 0.12,
  };
}

function hashEntityUint(entityId: number, salt: number): number {
  let h = (Math.imul(entityId ^ salt, 2654435761) ^ (salt >>> 7)) | 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return (h ^ (h >>> 13)) >>> 0;
}

/**
 * Computes a smooth, strictly forward-playing, organically varied animation frame index per building:
 * - Respects per-building minimum durations & `tm_*` timings so fires stay fluid and pastures stay calm
 * - Adds deterministic tempo jitter & full-cycle phase offset so identical neighboring buildings desynchronize
 * - Inserts smooth zero-jump grazing/idle pauses (two per-cycle shifting pauses for pastures) so animals
 *   pause at different spots each lap without ever walking backward
 */
export function computeBuildingAnimFrame(
  elapsedMs: number,
  entityId: number,
  durationMs: number,
  frameCount: number,
  speedMultiplier = 1,
  spec?: Pick<BuildingAnimationSpec, 'minDurationMs' | 'durationScale' | 'restFraction' | 'multiPause' | 'tempoJitter'>,
): number {
  if (frameCount <= 1 || speedMultiplier <= 0) return 0;

  const minDur = spec?.minDurationMs ?? 1000;
  const durScale = spec?.durationScale ?? 1.15;
  const jitter = spec?.tempoJitter ?? 0.12;
  const baseRest = spec?.restFraction ?? 0;
  const multiPause = spec?.multiPause ?? false;

  const rawDur = durationMs > 0 ? durationMs * durScale : minDur;
  const tempoUnit = (hashEntityUint(entityId, 0x9e3779b1) % 1000) / 1000;
  const tempoFactor = 1 + (tempoUnit * 2 - 1) * jitter;
  const effectiveDuration = Math.max(400, (Math.max(minDur, rawDur) * tempoFactor) / speedMultiplier);

  // Golden-ratio low-discrepancy spacing guarantees consecutively placed farms/windmills
  // (adjacent entity IDs) start far apart in the cycle instead of clustering by chance.
  const goldenPhase = (entityId * 0.6180339887498949) % 1;
  const hashJitter = ((hashEntityUint(entityId, 0x85ebca6b) % 1000) / 1000) * 0.12;
  const phaseMs = (((goldenPhase + hashJitter) % 1) + 1) % 1 * effectiveDuration;
  const shiftedMs = elapsedMs + phaseMs;
  const cycleIndex = Math.floor(shiftedMs / effectiveDuration);
  const cycleU = (((shiftedMs % effectiveDuration) + effectiveDuration) % effectiveDuration) / effectiveDuration;

  let motionProgress = cycleU;
  if (baseRest > 0.01) {
    const cycleSalt = Math.imul(cycleIndex + 1, 0x27d4eb2f);
    const restVar = (hashEntityUint(entityId, 0xc2b2ae35 ^ cycleSalt) % 1000) / 1000;
    const restFrac = Math.min(0.48, Math.max(0.08, baseRest * (0.7 + restVar * 0.6)));
    const activeFrac = 1 - restFrac;

    if (multiPause) {
      // Two distinct grazing stops per lap whose positions & split vary gently from lap to lap
      const p1 = 0.12 + ((hashEntityUint(entityId, 0x165667b1 ^ cycleSalt) % 1000) / 1000) * 0.3;
      const p2 = 0.56 + ((hashEntityUint(entityId, 0x94d049bb ^ cycleSalt) % 1000) / 1000) * 0.32;
      const split = 0.32 + ((hashEntityUint(entityId, 0x62a9d9ed ^ cycleSalt) % 1000) / 1000) * 0.36;
      const r1 = restFrac * split;
      const r2 = restFrac - r1;

      const s1Start = p1 * activeFrac;
      const s1End = s1Start + r1;
      const s2Start = p2 * activeFrac + r1;
      const s2End = s2Start + r2;

      if (cycleU < s1Start) {
        motionProgress = cycleU / activeFrac;
      } else if (cycleU < s1End) {
        motionProgress = p1;
      } else if (cycleU < s2Start) {
        motionProgress = (cycleU - r1) / activeFrac;
      } else if (cycleU < s2End) {
        motionProgress = p2;
      } else {
        motionProgress = (cycleU - restFrac) / activeFrac;
      }
    } else {
      const pauseAt = 0.15 + ((hashEntityUint(entityId, 0x27d4eb2f ^ cycleSalt) % 1000) / 1000) * 0.7;
      const pauseStart = pauseAt * activeFrac;
      if (cycleU < pauseStart) {
        motionProgress = cycleU / activeFrac;
      } else if (cycleU < pauseStart + restFrac) {
        motionProgress = pauseAt;
      } else {
        motionProgress = (cycleU - restFrac) / activeFrac;
      }
    }
  }

  return Math.floor(Math.min(0.999999, Math.max(0, motionProgress)) * frameCount) % frameCount;
}

interface RenderedEntity extends DepthSortable {
  data: BuildingInstanceData;
  readonly sprite: Sprite;
  animSeq?: AnimSequence;
  animSpec?: BuildingAnimationSpec;
  lastFrameIndex: number;
}

interface RenderedUnit extends DepthSortable {
  readonly sprite: Sprite;
  slotId: number;
  stamp: number;
}

function hashCoords(x: number, y: number, count: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) % count;
}

function addAlignedTile(tilemap: CompositeTilemap, tex: Texture, sx: number, sy: number, bleedPx = 0): void {
  const origW = tex.orig.width;
  const origH = tex.orig.height;
  const anchorX = tex.defaultAnchor?.x ?? 0.5;
  const anchorY = tex.defaultAnchor?.y ?? 0.5;
  const trimX = tex.trim ? tex.trim.x : 0;
  const trimY = tex.trim ? tex.trim.y : 0;
  const drawX = sx - anchorX * origW + trimX - bleedPx * 0.5;
  const drawY = sy - anchorY * origH + trimY - bleedPx * 0.5;
  tilemap.tile(tex, drawX, drawY, {
    tileWidth: tex.frame.width + bleedPx,
    tileHeight: tex.frame.height + bleedPx,
  });
}

function resolveUnitActionName(actionCode: number, carryFlag: number): string {
  if (actionCode === UNIT_ACTION_CODE.WORK) return 'work';
  if (actionCode === UNIT_ACTION_CODE.MOVE) return carryFlag > 0 ? 'move_full' : 'move';
  return carryFlag > 0 ? 'idle_full' : 'idle';
}

function isShipUnitType(unitTypeId: number): boolean {
  return (
    unitTypeId === UNITS.HUKER_SHIP ||
    unitTypeId === UNITS.FISHER_BOAT ||
    unitTypeId === UNITS.PIRATE_SHIP ||
    unitTypeId === UNITS.TRADER_SHIP ||
    unitTypeId === UNITS.USABLE_FISHER_BOAT ||
    unitTypeId === UNITS.FRIGATE ||
    unitTypeId === UNITS.SHIP_OF_THE_LINE
  );
}

/**
 * Renders the map across the 6-layer PixiJS stage:
 * - `water` & `terrain` CompositeTilemaps
 * - `decal` layer for flat roads (`TRAIL`)
 * - `entity` layer for multi-tile buildings, nature objects, and interpolated movable units
 */
export class MapRenderer {
  private readonly layers: RenderLayers;
  private readonly assets: AssetLoader;
  private readonly gameData: GameData;
  private readonly depthSorter = new DepthSorter();
  private readonly entities: RenderedEntity[] = [];
  private readonly vegetationEntities: RenderedEntity[] = [];
  private readonly animatedEntities: RenderedEntity[] = [];
  private readonly roadSprites = new Map<number, RenderedEntity>();
  private readonly entityById = new Map<number, RenderedEntity>();
  private readonly unitSprites = new Map<number, RenderedUnit>();
  private readonly combinedSortables: DepthSortable[] = [];
  private readonly staleUnitIds: number[] = [];
  private readonly sortedTiles: Array<{ tile: MapTileTuple; depth: number }> = [];
  private readonly tempScreen: IsoPoint = { x: 0, y: 0 };
  private readonly tempView: IsoPoint = { x: 0, y: 0 };
  private currentMap: MapData | null = null;
  private fog: FogOfWarGrid | null = null;
  private rotation: CameraRotation = 45;
  private unitRenderStamp = 0;
  private lastElapsedMs = 0;

  constructor(layers: RenderLayers, assets: AssetLoader, gameData: GameData) {
    this.layers = layers;
    this.assets = assets;
    this.gameData = gameData;
    this.layers.decal.sortableChildren = true;
  }

  setFogGrid(fog: FogOfWarGrid | null): void {
    this.fog = fog;
    this.refreshFogVisibility();
  }

  private localPlayerId: number = FACTIONS.PLAYER;

  setLocalPlayerId(ownerId: number): void {
    this.localPlayerId = ownerId;
    this.refreshFogVisibility();
  }

  refreshFogVisibility(): void {
    for (const road of this.roadSprites.values()) {
      road.sprite.visible = Boolean(road.sprite.texture) && this.isBuildingExplored(road.data);
    }
    for (let i = 0; i < this.entities.length; i++) {
      const ent = this.entities[i];
      if (!ent) continue;
      ent.sprite.visible = Boolean(ent.sprite.texture) && this.isBuildingExplored(ent.data);
    }
  }

  private isBuildingExplored(b: BuildingInstanceData): boolean {
    const f = this.fog;
    if (!f || !f.enabled || b.ownerId === this.localPlayerId) return true;
    const x1 = b.x + Math.max(0, b.sizeX - 1);
    const y1 = b.y + Math.max(0, b.sizeY - 1);
    const cx = b.x + Math.floor(b.sizeX * 0.5);
    const cy = b.y + Math.floor(b.sizeY * 0.5);
    return (
      f.isExplored(cx, cy) ||
      f.isExplored(b.x, b.y) ||
      f.isExplored(x1, b.y) ||
      f.isExplored(b.x, y1) ||
      f.isExplored(x1, y1)
    );
  }

  setMap(map: MapData, buildings: readonly BuildingInstanceData[], rotation: CameraRotation): void {
    this.currentMap = map;
    this.rotation = rotation;
    this.rebuildAllSprites(buildings);
    this.renderTerrainAndWater(map);
    this.updateEntitiesAndRoads();
  }

  setRotation(rotation: CameraRotation): void {
    if (this.rotation === rotation) return;
    this.rotation = rotation;
    if (this.currentMap) {
      this.renderTerrainAndWater(this.currentMap);
      this.updateEntitiesAndRoads();
    }
  }

  applyBuildingDiff(
    added: readonly BuildingInstanceData[],
    updated: readonly BuildingInstanceData[],
    removedIds: readonly number[],
  ): void {
    for (let i = 0; i < removedIds.length; i++) {
      const id = removedIds[i];
      if (id === undefined) continue;
      const ent = this.entityById.get(id);
      if (ent) {
        this.entityById.delete(id);
        this.layers.entity.removeChild(ent.sprite);
        ent.sprite.destroy();
        const idx = this.entities.indexOf(ent);
        if (idx >= 0) this.entities.splice(idx, 1);
        const vIdx = this.vegetationEntities.indexOf(ent);
        if (vIdx >= 0) this.vegetationEntities.splice(vIdx, 1);
      }
      const road = this.roadSprites.get(id);
      if (road) {
        this.roadSprites.delete(id);
        this.layers.decal.removeChild(road.sprite);
        road.sprite.destroy();
      }
    }

    for (let i = 0; i < added.length; i++) {
      const b = added[i];
      if (b) this.createSpriteRecord(b);
    }

    for (let i = 0; i < updated.length; i++) {
      const b = updated[i];
      if (!b) continue;
      const target = this.roadSprites.get(b.id) ?? this.entityById.get(b.id);
      if (target) {
        target.data = b;
      }
    }

    if (added.length > 0 || updated.length > 0 || removedIds.length > 0) {
      this.updateEntitiesAndRoads();
    }
  }

  /** Re-resolves textures for all rendered buildings and roads (e.g. after lazy-loading a tier atlas). */
  refreshTextures(): void {
    if (this.entities.length > 0 || this.roadSprites.size > 0) {
      this.updateEntitiesAndRoads();
    }
  }

  /** Rebuilds tilemap GPU vertex buffers & refreshes all entity/road sprites after a WebGL context restore. */
  rebuildAfterContextRestore(): void {
    if (this.currentMap) {
      this.renderTerrainAndWater(this.currentMap);
      this.updateEntitiesAndRoads();
    }
  }

  /**
   * Zero-allocation per-frame update of interpolated unit positions, animated sprite frames,
   * and multi-tile topological depth ordering against buildings.
   */
  renderUnits(slots: readonly InterpolatedUnitSlot[], elapsedMs: number, resortDepth: boolean): void {
    this.unitRenderStamp++;
    const rot = this.rotation;
    const frameIndex = Math.floor(elapsedMs / 90);

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!slot) continue;

      let rec = this.unitSprites.get(slot.id);
      if (!rec) {
        const sprite = new Sprite();
        sprite.roundPixels = false;
        this.layers.entity.addChild(sprite);
        rec = {
          id: 1_000_000 + slot.id,
          vx0: 0,
          vx1: 1,
          vy0: 0,
          vy1: 1,
          zOrder: 0,
          sprite,
          slotId: slot.id,
          stamp: this.unitRenderStamp,
        };
        this.unitSprites.set(slot.id, rec);
        resortDepth = true;
      } else {
        rec.stamp = this.unitRenderStamp;
      }

      gridToScreen(slot.interpX, slot.interpY, rot, this.tempScreen);
      const isShip = isShipUnitType(slot.unitTypeId);
      const heaveY = isShip ? Math.sin(elapsedMs * 0.0026 + slot.id * 1.7) * 1.3 * ASSET_SCALE : 0;
      rec.sprite.position.set(this.tempScreen.x, this.tempScreen.y + heaveY);

      if (isShip) {
        const baseScale = slot.unitTypeId === UNITS.SHIP_OF_THE_LINE ? 1.16 : 1.0;
        const swellScale = baseScale * (1 + Math.sin(elapsedMs * 0.0021 + slot.id * 2.3) * 0.008);
        const turnCompress = 1 - Math.abs(slot.turnTilt) * 0.02;
        rec.sprite.rotation = slot.turnTilt * 0.045;
        rec.sprite.scale.set(swellScale * turnCompress, swellScale);
      } else {
        rec.sprite.rotation = 0;
        rec.sprite.scale.set(1, 1);
      }

      const gx = Math.round(slot.currX);
      const gy = Math.round(slot.currY);
      footprintToViewBounds(gx, gy, 1, 1, rot, rec);

      const unitDef = this.gameData.units[slot.unitTypeId];
      const setId = unitDef?.actionsets[0]?.[0]?.setId ?? 'as_carrier0';
      const actionName = resolveUnitActionName(slot.actionCode, slot.carryFlag);
      const viewRot = getViewSpriteRotation(slot.visualHeading, rot);
      const tex = this.assets.resolveActionTexture(
        this.gameData.actionSetIndex,
        setId,
        actionName === 'work' ? [actionName, 'fire_left', 'move', 'idle'] : [actionName, 'move', 'idle'],
        viewRot,
        frameIndex,
      );
      const tileExplored = !this.fog || !this.fog.enabled || this.fog.isExplored(gx, gy);
      if (tex && tileExplored) {
        rec.sprite.texture = tex;
        rec.sprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        rec.sprite.tint =
          slot.unitTypeId === UNITS.MUSKETEER
            ? 0x93c5fd
            : slot.unitTypeId === UNITS.SIEGE_CANNON
              ? 0xfdba74
              : slot.unitTypeId === UNITS.SHIP_OF_THE_LINE
                ? 0xfde68a
                : 0xffffff;
        rec.sprite.visible = true;
      } else {
        rec.sprite.visible = false;
      }
    }

    this.staleUnitIds.length = 0;
    for (const [id, rec] of this.unitSprites) {
      if (rec.stamp !== this.unitRenderStamp) {
        this.staleUnitIds.push(id);
      }
    }
    if (this.staleUnitIds.length > 0) {
      for (let i = 0; i < this.staleUnitIds.length; i++) {
        const id = this.staleUnitIds[i];
        if (id === undefined) continue;
        const rec = this.unitSprites.get(id);
        if (rec) {
          this.layers.entity.removeChild(rec.sprite);
          rec.sprite.destroy();
          this.unitSprites.delete(id);
        }
      }
      resortDepth = true;
    }

    if (resortDepth) {
      this.sortAllEntities();
    }
  }

  private rebuildAllSprites(buildings: readonly BuildingInstanceData[]): void {
    for (const child of this.layers.entity.removeChildren()) child.destroy();
    for (const road of this.roadSprites.values()) {
      this.layers.decal.removeChild(road.sprite);
      road.sprite.destroy();
    }
    this.entities.length = 0;
    this.vegetationEntities.length = 0;
    this.animatedEntities.length = 0;
    this.entityById.clear();
    this.roadSprites.clear();
    this.unitSprites.clear();

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b) this.createSpriteRecord(b);
    }
  }

  private createSpriteRecord(b: BuildingInstanceData): void {
    const sprite = new Sprite();
    if (b.ownerId === FACTIONS.AI_OPPONENT) {
      sprite.tint = 0xd8b4fe;
    } else if (b.ownerId === FACTIONS.AI_OPPONENT_2) {
      sprite.tint = 0xfdba74;
    } else if (b.buildingId === BUILDINGS.COASTAL_BATTERY) {
      sprite.tint = 0xb8c7d9;
    }
    const record: RenderedEntity = {
      id: b.id,
      vx0: 0,
      vx1: 1,
      vy0: 0,
      vy1: 1,
      zOrder: 0,
      data: b,
      sprite,
      lastFrameIndex: -1,
    };
    if (b.buildingId === BUILDINGS.TRAIL || b.buildingId === BUILDINGS.GRAVEL_PATH) {
      this.layers.decal.addChild(sprite);
      this.roadSprites.set(b.id, record);
    } else {
      this.layers.entity.addChild(sprite);
      this.entities.push(record);
      this.entityById.set(b.id, record);
      if (b.buildingId === BUILDINGS.TREE || b.buildingId === BUILDINGS.AMBIENT) {
        sprite.roundPixels = false;
        this.vegetationEntities.push(record);
      }
    }
  }

  /**
   * Zero-allocation per-frame ambient & building animations for visible viewport entities:
   * 1) Procedural wind sway for vegetation (`TREE` & `AMBIENT`)
   * 2) Multi-frame sprite playback for animated buildings (Windmill blades, Bakery, Brewery,
   *    Distillery, Charcoal Burner, Salt Ponds, Smeltery, Toolmaker, Weaponsmith, Cannon Foundry,
   *    Signal Fire, Main Square, Alvearies, Pastures, Cattle Runs, Pigsties, and Crop Fields).
   */
  updateAmbientAnimations(
    elapsedMs: number,
    minWorldX = -Infinity,
    maxWorldX = Infinity,
    minWorldY = -Infinity,
    maxWorldY = Infinity,
    zoom = 1,
  ): void {
    // Throttle ambient sway & sprite-frame stepping to ~18 FPS so PixiJS does not rebuild
    // the entire entity RenderGroup transform batch 60 times per second on static scenes.
    if (this.lastElapsedMs > 0 && elapsedMs - this.lastElapsedMs < 55) {
      return;
    }
    this.lastElapsedMs = elapsedMs;
    const pad = 128 * ASSET_SCALE;
    const x0 = minWorldX - pad;
    const x1 = maxWorldX + pad;
    const y0 = minWorldY - pad;
    const y1 = maxWorldY + pad;

    if (zoom >= 0.48) {
      for (let i = 0; i < this.vegetationEntities.length; i++) {
        const ent = this.vegetationEntities[i];
        if (!ent || !ent.sprite.visible) continue;
        const sx = ent.sprite.x;
        const sy = ent.sprite.y;
        if (sx < x0 || sx > x1 || sy < y0 || sy > y1) continue;
        const phase = ent.data.x * 0.61 + ent.data.y * 0.37;
        const breeze = Math.sin(elapsedMs * 0.00085 + phase);
        const gust = Math.sin(elapsedMs * 0.00043 + ent.data.x * 0.14) * 0.4 + 0.6;
        ent.sprite.skew.x = breeze * gust * 0.015;
        ent.sprite.rotation = Math.sin(elapsedMs * 0.00068 + phase * 1.31) * 0.008;
      }
    }

    for (let i = 0; i < this.animatedEntities.length; i++) {
      const ent = this.animatedEntities[i];
      if (!ent || !this.isBuildingExplored(ent.data)) continue;
      const seq = ent.animSeq;
      if (!seq || seq.frames.length <= 1) continue;
      const sx = ent.sprite.x;
      const sy = ent.sprite.y;
      if (sx < x0 || sx > x1 || sy < y0 || sy > y1) continue;

      const spec = ent.animSpec;
      const frameIdx = computeBuildingAnimFrame(
        elapsedMs,
        ent.id,
        seq.durationMs,
        seq.frames.length,
        spec?.speedMultiplier ?? 1,
        spec,
      );
      if (frameIdx === ent.lastFrameIndex && ent.sprite.visible) continue;
      const frameKey = seq.frames[frameIdx];
      if (!frameKey) continue;
      const tex = this.assets.getOrRequestTexture(frameKey);
      if (tex) {
        ent.sprite.texture = tex;
        ent.sprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        ent.sprite.visible = true;
        ent.lastFrameIndex = frameIdx;
      }
    }
  }

  private renderTerrainAndWater(map: MapData): void {
    const { waterTilemap, coastTilemap, terrainTilemap } = this.layers;
    waterTilemap.clear();
    coastTilemap.clear();
    terrainTilemap.clear();

    const rot = this.rotation;
    const minX = Math.floor((map.bounds.minX - OCEAN_PADDING) / MEGA_WATER_STEP) * MEGA_WATER_STEP;
    const minY = Math.floor((map.bounds.minY - OCEAN_PADDING) / MEGA_WATER_STEP) * MEGA_WATER_STEP;
    const maxX = map.bounds.maxX + OCEAN_PADDING;
    const maxY = map.bounds.maxY + OCEAN_PADDING;

    const deepSetId = this.gameData.tileSets[GROUND_ID.DEEP_WATER]?.[0] ?? 'ts_deep0';
    const deepTex = this.assets.resolveTileTexture(this.gameData.tileSetIndex, deepSetId, 'straight', rot);
    if (deepTex) {
      for (let gx = minX; gx <= maxX; gx += MEGA_WATER_STEP) {
        for (let gy = minY; gy <= maxY; gy += MEGA_WATER_STEP) {
          footprintScreenCenter(gx, gy, MEGA_WATER_STEP, MEGA_WATER_STEP, rot, this.tempScreen);
          addAlignedTile(waterTilemap, deepTex, this.tempScreen.x, this.tempScreen.y);
        }
      }
    }

    this.sortedTiles.length = 0;
    for (let i = 0; i < map.tiles.length; i++) {
      const tile = map.tiles[i];
      if (!tile) continue;
      rotateGridToView(tile[0], tile[1], rot, this.tempView);
      this.sortedTiles.push({
        tile,
        depth: this.tempView.x + this.tempView.y,
      });
    }
    this.sortedTiles.sort((a, b) => a.depth - b.depth);

    for (let i = 0; i < this.sortedTiles.length; i++) {
      const entry = this.sortedTiles[i];
      if (!entry) continue;
      const [gx, gy, groundId, actionId, tileRot] = entry.tile;
      const setList = this.gameData.tileSets[groundId];
      if (!setList || setList.length === 0) continue;

      const setIdx = setList.length === 1 ? 0 : hashCoords(gx, gy, setList.length);
      const setId = setList[setIdx];
      if (!setId) continue;

      const viewRot = getViewSpriteRotation((tileRot + 270) % 360, rot);
      const tex = this.assets.resolveTileTexture(this.gameData.tileSetIndex, setId, actionId, viewRot);
      if (!tex) continue;

      gridToScreen(gx, gy, rot, this.tempScreen);
      const isDeepOrShallow =
        groundId === GROUND_ID.DEEP_WATER ||
        groundId === GROUND_ID.SHALLOW_WATER ||
        groundId === GROUND_ID.SHALLOW_DEEP;
      const isCoastTransition = groundId === GROUND_ID.BEACH_SHALLOW;
      const target = isDeepOrShallow ? waterTilemap : isCoastTransition ? coastTilemap : terrainTilemap;
      addAlignedTile(target, tex, this.tempScreen.x, this.tempScreen.y, isDeepOrShallow ? 0 : 1);
    }
  }

  private updateEntitiesAndRoads(): void {
    const rot = this.rotation;

    for (const road of this.roadSprites.values()) {
      const b = road.data;
      gridToScreen(b.x, b.y, rot, this.tempScreen);
      rotateGridToView(b.x, b.y, rot, this.tempView);
      const viewRot = getViewSpriteRotation(315, rot);
      const tex = this.assets.resolveActionTexture(
        this.gameData.actionSetIndex,
        b.actionSetId,
        [b.action, 'single'],
        viewRot,
      );
      if (tex) {
        road.sprite.texture = tex;
        road.sprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        road.sprite.visible = this.isBuildingExplored(b);
      } else {
        road.sprite.visible = false;
      }
      road.sprite.position.set(this.tempScreen.x, this.tempScreen.y);
      road.sprite.zIndex = Math.round(this.tempView.x + this.tempView.y);
    }
    this.layers.decal.sortChildren();

    this.animatedEntities.length = 0;

    for (let i = 0; i < this.entities.length; i++) {
      const ent = this.entities[i];
      if (!ent) continue;
      const b = ent.data;

      footprintToViewBounds(b.x, b.y, b.sizeX, b.sizeY, rot, ent);
      footprintScreenCenter(b.x, b.y, b.sizeX, b.sizeY, rot, this.tempScreen);

      const viewRot = getBuildingViewSpriteRotation(b.rotation, rot);
      const animSpec = resolveBuildingAnimationSpec(b);
      const seq = this.assets.resolveActionSequence(
        this.gameData.actionSetIndex,
        b.actionSetId,
        animSpec.preferredActions,
        viewRot,
      );
      const isAnimated = Boolean(animSpec.animate && seq && seq.frames.length > 1);
      ent.animSeq = isAnimated ? seq : undefined;
      ent.animSpec = isAnimated ? animSpec : undefined;
      const frameIdx =
        isAnimated && seq
          ? computeBuildingAnimFrame(
              this.lastElapsedMs,
              ent.id,
              seq.durationMs,
              seq.frames.length,
              animSpec.speedMultiplier,
              animSpec,
            )
          : 0;
      const frameKey = seq?.frames[frameIdx];
      const tex = frameKey ? this.assets.getOrRequestTexture(frameKey) : undefined;
      if (tex) {
        ent.sprite.texture = tex;
        ent.sprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        ent.sprite.visible = this.isBuildingExplored(b);
        ent.lastFrameIndex = frameIdx;
      } else {
        ent.sprite.visible = false;
        ent.lastFrameIndex = -1;
      }
      if (isAnimated) {
        this.animatedEntities.push(ent);
      }
      ent.sprite.position.set(this.tempScreen.x, this.tempScreen.y);
      if (b.underConstruction) {
        const prog = Math.max(0, Math.min(1, b.constructionProgress ?? 0));
        ent.sprite.alpha = 0.48 + prog * 0.44;
        ent.sprite.tint = 0xfde68a;
        ent.sprite.scale.set(1, 1);
      } else if (b.regrowing) {
        ent.sprite.alpha = 0.68;
        ent.sprite.tint = 0xbef264;
        ent.sprite.scale.set(0.55, 0.55);
      } else if (b.paused) {
        ent.sprite.alpha = 0.84;
        ent.sprite.tint = 0x94a3b8;
        ent.sprite.scale.set(1, 1);
      } else {
        ent.sprite.alpha = 1;
        ent.sprite.scale.set(1, 1);
        ent.sprite.tint =
          b.ownerId === FACTIONS.AI_OPPONENT
            ? 0xd8b4fe
            : b.ownerId === FACTIONS.AI_OPPONENT_2
              ? 0xfdba74
              : 0xffffff;
      }
    }

    this.sortAllEntities();
  }

  private sortAllEntities(): void {
    this.combinedSortables.length = 0;
    for (let i = 0; i < this.entities.length; i++) {
      const ent = this.entities[i];
      if (ent) this.combinedSortables.push(ent);
    }
    for (const unit of this.unitSprites.values()) {
      this.combinedSortables.push(unit);
    }
    this.depthSorter.sort(this.combinedSortables);

    for (let i = 0; i < this.entities.length; i++) {
      const ent = this.entities[i];
      if (ent) ent.sprite.zIndex = ent.zOrder;
    }
    for (const unit of this.unitSprites.values()) {
      unit.sprite.zIndex = unit.zOrder;
    }
    this.layers.entity.sortChildren();
  }
}
