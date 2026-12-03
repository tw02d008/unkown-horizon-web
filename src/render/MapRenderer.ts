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
import type { BuildingInstanceData, GameData, MapData, MapTileTuple } from '../shared/types';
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

interface RenderedEntity extends DepthSortable {
  data: BuildingInstanceData;
  readonly sprite: Sprite;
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
    unitTypeId === UNITS.FRIGATE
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
  private readonly roadSprites = new Map<number, RenderedEntity>();
  private readonly entityById = new Map<number, RenderedEntity>();
  private readonly unitSprites = new Map<number, RenderedUnit>();
  private readonly combinedSortables: DepthSortable[] = [];
  private readonly staleUnitIds: number[] = [];
  private readonly sortedTiles: Array<{ tile: MapTileTuple; depth: number }> = [];
  private readonly tempScreen: IsoPoint = { x: 0, y: 0 };
  private readonly tempView: IsoPoint = { x: 0, y: 0 };
  private currentMap: MapData | null = null;
  private rotation: CameraRotation = 45;
  private unitRenderStamp = 0;

  constructor(layers: RenderLayers, assets: AssetLoader, gameData: GameData) {
    this.layers = layers;
    this.assets = assets;
    this.gameData = gameData;
    this.layers.decal.sortableChildren = true;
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
        const swellScale = 1 + Math.sin(elapsedMs * 0.0021 + slot.id * 2.3) * 0.008;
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
      if (tex) {
        rec.sprite.texture = tex;
        rec.sprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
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
    for (const child of this.layers.decal.removeChildren()) child.destroy();
    this.entities.length = 0;
    this.vegetationEntities.length = 0;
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
   * Zero-allocation procedural wind sway for visible vegetation (`TREE` & `AMBIENT`),
   * leaving trunks grounded at their anchor while smoothly swaying canopies sub-pixel.
   */
  updateAmbientAnimations(
    elapsedMs: number,
    minWorldX = -Infinity,
    maxWorldX = Infinity,
    minWorldY = -Infinity,
    maxWorldY = Infinity,
  ): void {
    const pad = 128 * ASSET_SCALE;
    const x0 = minWorldX - pad;
    const x1 = maxWorldX + pad;
    const y0 = minWorldY - pad;
    const y1 = maxWorldY + pad;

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
        road.sprite.visible = true;
      } else {
        road.sprite.visible = false;
      }
      road.sprite.position.set(this.tempScreen.x, this.tempScreen.y);
      road.sprite.zIndex = Math.round(this.tempView.x + this.tempView.y);
    }
    this.layers.decal.sortChildren();

    for (let i = 0; i < this.entities.length; i++) {
      const ent = this.entities[i];
      if (!ent) continue;
      const b = ent.data;

      footprintToViewBounds(b.x, b.y, b.sizeX, b.sizeY, rot, ent);
      footprintScreenCenter(b.x, b.y, b.sizeX, b.sizeY, rot, this.tempScreen);

      const viewRot = getBuildingViewSpriteRotation(b.rotation, rot);
      const tex = this.assets.resolveActionTexture(
        this.gameData.actionSetIndex,
        b.actionSetId,
        [b.action, 'idle', 'idle_full'],
        viewRot,
      );
      if (tex) {
        ent.sprite.texture = tex;
        ent.sprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        ent.sprite.visible = true;
      } else {
        ent.sprite.visible = false;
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
