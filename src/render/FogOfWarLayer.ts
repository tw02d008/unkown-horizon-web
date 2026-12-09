import { Container, Graphics } from 'pixi.js';
import type { CameraRotation } from '../shared/constants';
import { FOG_CELL_SIZE, type FogOfWarGrid } from '../shared/fogOfWar';
import { gridToScreen } from './iso/IsoMath';

/**
 * Renders completely opaque (100 % blickdicht) nautical Fog of War over unexplored 2×2-tile blocks,
 * with a soft cloudy mist bank along the explored/unexplored frontier.
 *
 * Uses per-row run-length merging with individual convex `.poly().fill()` calls so PixiJS v8
 * triangulation never punches even-odd holes where polygons touch, and aligns strictly to tile
 * boundaries (`tile - 0.5`).
 */
export class FogOfWarLayer {
  private readonly container = new Container({ label: 'fog-of-war' });
  private readonly shroudGfx = new Graphics({ label: 'fog-of-war-shroud' });
  private readonly mistGfx = new Graphics({ label: 'fog-of-war-mist' });
  private grid: FogOfWarGrid | null = null;
  private rotation: CameraRotation = 45;
  private readonly p0 = { x: 0, y: 0 };
  private readonly p1 = { x: 0, y: 0 };
  private readonly p2 = { x: 0, y: 0 };
  private readonly p3 = { x: 0, y: 0 };
  private readonly pc = { x: 0, y: 0 };

  constructor(parent: Container) {
    this.container.addChild(this.shroudGfx, this.mistGfx);
    parent.addChild(this.container);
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
    this.shroudGfx.clear();
    this.mistGfx.clear();
  }

  private rebuild(): void {
    this.shroudGfx.clear();
    this.mistGfx.clear();
    const g = this.grid;
    if (!g || !g.enabled) return;

    const rot = this.rotation;
    // Tiny overscan eliminates subpixel hairline seams between adjacent spans without overlap holes.
    const seamPad = 0.08;
    const shroudStyle = { color: 0x07131f, alpha: 1 };

    // Pass 1: 100 % opaque merged row spans covering EVERY unexplored cell (inner + border).
    for (let cy = 0; cy < g.rows; cy++) {
      const rowOff = cy * g.cols;
      const y0 = g.minY + cy * FOG_CELL_SIZE - 0.5 - seamPad;
      const y1 = g.minY + (cy + 1) * FOG_CELL_SIZE - 0.5 + seamPad;

      let cx = 0;
      while (cx < g.cols) {
        if (g.cells[rowOff + cx] === 1) {
          cx++;
          continue;
        }
        const startCx = cx;
        while (cx < g.cols && g.cells[rowOff + cx] !== 1) {
          cx++;
        }
        const endCx = cx;

        const x0 = g.minX + startCx * FOG_CELL_SIZE - 0.5 - seamPad;
        const x1 = g.minX + endCx * FOG_CELL_SIZE - 0.5 + seamPad;

        gridToScreen(x0, y0, rot, this.p0);
        gridToScreen(x1, y0, rot, this.p1);
        gridToScreen(x1, y1, rot, this.p2);
        gridToScreen(x0, y1, rot, this.p3);

        this.shroudGfx
          .poly([
            this.p0.x, this.p0.y,
            this.p1.x, this.p1.y,
            this.p2.x, this.p2.y,
            this.p3.x, this.p3.y,
          ])
          .fill(shroudStyle);
      }
    }

    // Pass 2: Soft maritime cloud/mist puffs along the frontier between explored and unexplored cells.
    // Drawn ON TOP of the 100 % opaque shroud so nothing behind the frontier can ever peek through.
    for (let cy = 0; cy < g.rows; cy++) {
      const rowOff = cy * g.cols;
      for (let cx = 0; cx < g.cols; cx++) {
        if (g.cells[rowOff + cx] === 1) continue;

        const touchesExplored =
          (cx > 0 && g.cells[rowOff + cx - 1] === 1) ||
          (cx + 1 < g.cols && g.cells[rowOff + cx + 1] === 1) ||
          (cy > 0 && g.cells[rowOff - g.cols + cx] === 1) ||
          (cy + 1 < g.rows && g.cells[rowOff + g.cols + cx] === 1);
        if (!touchesExplored) continue;

        const tileCx = g.minX + (cx + 0.5) * FOG_CELL_SIZE - 0.5;
        const tileCy = g.minY + (cy + 0.5) * FOG_CELL_SIZE - 0.5;
        gridToScreen(tileCx, tileCy, rot, this.pc);

        const hash = ((cx * 73856093) ^ (cy * 19349663)) & 0xff;
        const rx = 38 + (hash % 14);
        const ry = 20 + ((hash >> 3) % 8);
        const ox = ((hash & 7) - 3.5) * 2.5;
        const oy = (((hash >> 4) & 7) - 3.5) * 1.5;

        this.mistGfx
          .ellipse(this.pc.x + ox, this.pc.y + oy, rx, ry)
          .fill({ color: 0x0d2136, alpha: 0.72 });
        this.mistGfx
          .ellipse(this.pc.x + ox * 0.4, this.pc.y + oy * 0.4 - 4, rx * 0.7, ry * 0.65)
          .fill({ color: 0x1d3b57, alpha: 0.28 });
      }
    }
  }
}
