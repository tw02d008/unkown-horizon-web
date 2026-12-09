import { Container, Graphics } from 'pixi.js';
import { ASSET_SCALE, FACTIONS, type CameraRotation } from '../shared/constants';
import type { WorldGrid } from '../sim/world/Grid';
import { gridToScreen, type IsoPoint } from './iso/IsoMath';

export interface TerritoryEdgeSegment {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly ownerId: number;
  readonly inland: boolean;
}

/**
 * Pure geometry extraction for settlement territory borders across all owned tiles.
 * Splits edges into inland frontiers (land-to-unclaimed / faction borders) and coastal outlines.
 */
export function extractTerritoryBorderSegments(
  grid: WorldGrid,
  camRotation: CameraRotation,
): TerritoryEdgeSegment[] {
  const segments: TerritoryEdgeSegment[] = [];
  const p0: IsoPoint = { x: 0, y: 0 };
  const p1: IsoPoint = { x: 0, y: 0 };
  const p2: IsoPoint = { x: 0, y: 0 };
  const p3: IsoPoint = { x: 0, y: 0 };

  const { minX, minY, width, height, settlementOwner, islandIds } = grid;
  for (let row = 0; row < height; row++) {
    const ty = minY + row;
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const owner = settlementOwner[idx] ?? -1;
      if (owner <= 0) continue;

      const tx = minX + col;
      const myIsland = islandIds[idx] ?? -1;

      const nOwner = grid.getSettlementOwner(tx, ty - 1);
      const eOwner = grid.getSettlementOwner(tx + 1, ty);
      const sOwner = grid.getSettlementOwner(tx, ty + 1);
      const wOwner = grid.getSettlementOwner(tx - 1, ty);

      if (nOwner === owner && eOwner === owner && sOwner === owner && wOwner === owner) {
        continue;
      }

      gridToScreen(tx - 0.5, ty - 0.5, camRotation, p0);
      gridToScreen(tx + 0.5, ty - 0.5, camRotation, p1);
      gridToScreen(tx + 0.5, ty + 0.5, camRotation, p2);
      gridToScreen(tx - 0.5, ty + 0.5, camRotation, p3);

      if (nOwner !== owner) {
        const inland = grid.getIslandId(tx, ty - 1) === myIsland && myIsland >= 0;
        segments.push({ x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y, ownerId: owner, inland });
      }
      if (eOwner !== owner) {
        const inland = grid.getIslandId(tx + 1, ty) === myIsland && myIsland >= 0;
        segments.push({ x0: p1.x, y0: p1.y, x1: p2.x, y1: p2.y, ownerId: owner, inland });
      }
      if (sOwner !== owner) {
        const inland = grid.getIslandId(tx, ty + 1) === myIsland && myIsland >= 0;
        segments.push({ x0: p2.x, y0: p2.y, x1: p3.x, y1: p3.y, ownerId: owner, inland });
      }
      if (wOwner !== owner) {
        const inland = grid.getIslandId(tx - 1, ty) === myIsland && myIsland >= 0;
        segments.push({ x0: p3.x, y0: p3.y, x1: p0.x, y1: p0.y, ownerId: owner, inland });
      }
    }
  }
  return segments;
}

/**
 * Renders crisp isometric settlement territory borders directly onto the ground layer
 * so players immediately see where their buildable area ends. Rebuilt only on claim
 * changes or camera rotations (zero per-frame cost).
 */
export class TerritoryBorderOverlay {
  private readonly gfx = new Graphics();
  private visible = true;
  private emphasized = false;
  private lastGrid: WorldGrid | null = null;
  private lastRotation: CameraRotation = 45;

  constructor(territoryLayer: Container) {
    territoryLayer.addChild(this.gfx);
  }

  isVisible(): boolean {
    return this.visible;
  }

  setVisible(next: boolean): void {
    this.visible = next;
    this.gfx.visible = next;
  }

  setEmphasized(emphasized: boolean): void {
    if (this.emphasized === emphasized) return;
    this.emphasized = emphasized;
    if (this.lastGrid) {
      this.rebuild(this.lastGrid, this.lastRotation);
    }
  }

  clear(): void {
    this.lastGrid = null;
    this.gfx.clear();
  }

  rebuild(grid: WorldGrid, camRotation: CameraRotation): void {
    this.lastGrid = grid;
    this.lastRotation = camRotation;
    this.gfx.clear();

    const segments = extractTerritoryBorderSegments(grid, camRotation);
    if (segments.length === 0) return;

    const inlandWidth = (this.emphasized ? 3.8 : 2.6) * ASSET_SCALE;
    const haloWidth = inlandWidth + 2.2 * ASSET_SCALE;
    const coastWidth = (this.emphasized ? 2.2 : 1.5) * ASSET_SCALE;
    const inlandAlpha = this.emphasized ? 0.96 : 0.78;
    const coastAlpha = this.emphasized ? 0.52 : 0.34;

    // 1. Subtle dark halo beneath inland frontier lines for crisp contrast over grass & trees
    let hasHalo = false;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i]!;
      if (!s.inland) continue;
      this.gfx.moveTo(s.x0, s.y0).lineTo(s.x1, s.y1);
      hasHalo = true;
    }
    if (hasHalo) {
      this.gfx.stroke({ width: haloWidth, color: 0x0b1623, alpha: this.emphasized ? 0.62 : 0.45, cap: 'round' });
    }

    // 2. Player territory (warm gold) & AI territory (violet), split by inland vs coastal prominence
    const drawBatch = (ownerId: number, inland: boolean, color: number, width: number, alpha: number): void => {
      let drawn = false;
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i]!;
        if (s.ownerId !== ownerId || s.inland !== inland) continue;
        this.gfx.moveTo(s.x0, s.y0).lineTo(s.x1, s.y1);
        drawn = true;
      }
      if (drawn) {
        this.gfx.stroke({ width, color, alpha, cap: 'round' });
      }
    };

    drawBatch(FACTIONS.PLAYER, false, 0xf4d35e, coastWidth, coastAlpha);
    drawBatch(FACTIONS.PLAYER, true, 0xf4d35e, inlandWidth, inlandAlpha);
    drawBatch(FACTIONS.PLAYER_2, false, 0xe63946, coastWidth, coastAlpha);
    drawBatch(FACTIONS.PLAYER_2, true, 0xe63946, inlandWidth, inlandAlpha);
    drawBatch(FACTIONS.PLAYER_3, false, 0x2a9d8f, coastWidth, coastAlpha);
    drawBatch(FACTIONS.PLAYER_3, true, 0x2a9d8f, inlandWidth, inlandAlpha);
    drawBatch(FACTIONS.PLAYER_4, false, 0xa855f7, coastWidth, coastAlpha);
    drawBatch(FACTIONS.PLAYER_4, true, 0xa855f7, inlandWidth, inlandAlpha);
    drawBatch(FACTIONS.AI_OPPONENT, false, 0xc084fc, coastWidth, coastAlpha);
    drawBatch(FACTIONS.AI_OPPONENT, true, 0xc084fc, inlandWidth, inlandAlpha);
    drawBatch(FACTIONS.AI_OPPONENT_2, false, 0xfb923c, coastWidth, coastAlpha);
    drawBatch(FACTIONS.AI_OPPONENT_2, true, 0xfb923c, inlandWidth, inlandAlpha);
  }
}
