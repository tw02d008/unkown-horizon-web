import { Container, Graphics } from 'pixi.js';
import type { CameraRotation } from '../shared/constants';
import { FOG_CELL_SIZE, type FogOfWarGrid } from '../shared/fogOfWar';
import { gridToScreen } from './iso/IsoMath';

/**
 * Renders atmospheric nautical Fog of War over unexplored 2×2-tile blocks.
 * Rebuilds its PixiJS Graphics geometry only when newly explored cells arrive or the camera rotates.
 */
export class FogOfWarLayer {
  private readonly gfx = new Graphics({ label: 'fog-of-war-gfx' });
  private grid: FogOfWarGrid | null = null;
  private rotation: CameraRotation = 45;
  private readonly p0 = { x: 0, y: 0 };
  private readonly p1 = { x: 0, y: 0 };
  private readonly p2 = { x: 0, y: 0 };
  private readonly p3 = { x: 0, y: 0 };

  constructor(parent: Container) {
    parent.addChild(this.gfx);
  }

  setGrid(grid: FogOfWarGrid | null, rot: CameraRotation): void {
    this.grid = grid;
    this.rotation = rot;
    this.rebuild();
  }

  setRotation(rot: CameraRotation): void {
    if (rot === this.rotation) return;
    this.rotation = rot;
    this.rebuild();
  }

  applyRevealed(indices: readonly number[]): void {
    if (!this.grid || !this.grid.enabled || indices.length === 0) return;
    if (this.grid.applyRevealedIndices(indices)) {
      this.rebuild();
    }
  }

  clear(): void {
    this.grid = null;
    this.gfx.clear();
  }

  private rebuild(): void {
    this.gfx.clear();
    const g = this.grid;
    if (!g || !g.enabled) return;

    const pad = 0.22; // Slight overlap avoids hairline seams between adjacent fog diamonds
    const rot = this.rotation;

    // Pass 1: Deep shroud for fully unexplored cells (not touching explored edge)
    // Pass 2: Softer mist border for unexplored cells adjacent to explored water/land
    const innerPolys: number[][] = [];
    const edgePolys: number[][] = [];

    for (let cy = 0; cy < g.rows; cy++) {
      const rowOff = cy * g.cols;
      const y0 = g.minY + cy * FOG_CELL_SIZE - pad;
      const y1 = g.minY + (cy + 1) * FOG_CELL_SIZE + pad;
      for (let cx = 0; cx < g.cols; cx++) {
        if (g.cells[rowOff + cx] === 1) continue;

        const touchesExplored =
          (cx > 0 && g.cells[rowOff + cx - 1] === 1) ||
          (cx + 1 < g.cols && g.cells[rowOff + cx + 1] === 1) ||
          (cy > 0 && g.cells[rowOff - g.cols + cx] === 1) ||
          (cy + 1 < g.rows && g.cells[rowOff + g.cols + cx] === 1);

        const x0 = g.minX + cx * FOG_CELL_SIZE - pad;
        const x1 = g.minX + (cx + 1) * FOG_CELL_SIZE + pad;

        gridToScreen(x0, y0, rot, this.p0);
        gridToScreen(x1, y0, rot, this.p1);
        gridToScreen(x1, y1, rot, this.p2);
        gridToScreen(x0, y1, rot, this.p3);

        const poly = [
          this.p0.x, this.p0.y,
          this.p1.x, this.p1.y,
          this.p2.x, this.p2.y,
          this.p3.x, this.p3.y,
        ];
        if (touchesExplored) edgePolys.push(poly);
        else innerPolys.push(poly);
      }
    }

    for (let i = 0; i < innerPolys.length; i++) {
      this.gfx.poly(innerPolys[i]!);
    }
    if (innerPolys.length > 0) {
      this.gfx.fill({ color: 0x0a1929, alpha: 0.94 });
    }

    for (let i = 0; i < edgePolys.length; i++) {
      this.gfx.poly(edgePolys[i]!);
    }
    if (edgePolys.length > 0) {
      this.gfx.fill({ color: 0x10273e, alpha: 0.62 });
    }
  }
}
