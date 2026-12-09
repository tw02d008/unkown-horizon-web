import type { IslandInfo, MapData } from './types';

export const FOG_CELL_SIZE = 2;

export interface FogOfWarSnapshot {
  readonly enabled: boolean;
  readonly exploredCells: number[];
}

/**
 * Compact 2×2-tile exploration grid shared between SimWorld (worker) and Renderer/Minimap (main).
 * Tracks permanently explored areas with O(1) lookup and tiny delta updates (`number[]` of newly revealed cells).
 */
export class FogOfWarGrid {
  readonly minX: number;
  readonly minY: number;
  readonly widthTiles: number;
  readonly heightTiles: number;
  readonly cols: number;
  readonly rows: number;
  readonly enabled: boolean;
  readonly cells: Uint8Array;

  constructor(bounds: MapData['bounds'], enabled: boolean) {
    this.minX = bounds.minX;
    this.minY = bounds.minY;
    this.widthTiles = Math.max(1, bounds.width);
    this.heightTiles = Math.max(1, bounds.height);
    this.cols = Math.ceil(this.widthTiles / FOG_CELL_SIZE);
    this.rows = Math.ceil(this.heightTiles / FOG_CELL_SIZE);
    this.enabled = enabled;
    this.cells = new Uint8Array(this.cols * this.rows);
    if (!enabled) {
      this.cells.fill(1);
    }
  }

  cellIndex(cx: number, cy: number): number {
    return cy * this.cols + cx;
  }

  tileToCell(gx: number, gy: number): [number, number] {
    const cx = Math.floor((gx - this.minX) / FOG_CELL_SIZE);
    const cy = Math.floor((gy - this.minY) / FOG_CELL_SIZE);
    return [
      Math.max(0, Math.min(this.cols - 1, cx)),
      Math.max(0, Math.min(this.rows - 1, cy)),
    ];
  }

  isCellExplored(cx: number, cy: number): boolean {
    if (!this.enabled) return true;
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return true;
    return this.cells[cy * this.cols + cx] === 1;
  }

  isExplored(gx: number, gy: number): boolean {
    if (!this.enabled) return true;
    const [cx, cy] = this.tileToCell(gx, gy);
    return this.cells[cy * this.cols + cx] === 1;
  }

  /** Returns true if at least one cell inside the island bounding box has been explored. */
  isIslandExplored(island: IslandInfo): boolean {
    if (!this.enabled) return true;
    const [cMinX, cMinY] = this.tileToCell(island.minX, island.minY);
    const [cMaxX, cMaxY] = this.tileToCell(island.maxX, island.maxY);
    for (let cy = cMinY; cy <= cMaxY; cy++) {
      const rowOff = cy * this.cols;
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        if (this.cells[rowOff + cx] === 1) return true;
      }
    }
    return false;
  }

  /**
   * Reveals a circular radius around `(gx, gy)` in tiles and returns only newly revealed cell indices.
   */
  revealCircle(gx: number, gy: number, radiusTiles: number): number[] {
    if (!this.enabled || radiusTiles <= 0) return [];
    const newlyRevealed: number[] = [];
    const rCells = Math.ceil(radiusTiles / FOG_CELL_SIZE);
    const [centerCx, centerCy] = this.tileToCell(gx, gy);
    const rSq = radiusTiles * radiusTiles;

    const x0 = Math.max(0, centerCx - rCells);
    const x1 = Math.min(this.cols - 1, centerCx + rCells);
    const y0 = Math.max(0, centerCy - rCells);
    const y1 = Math.min(this.rows - 1, centerCy + rCells);

    for (let cy = y0; cy <= y1; cy++) {
      const tileY = this.minY + (cy + 0.5) * FOG_CELL_SIZE;
      const dy = tileY - gy;
      const dySq = dy * dy;
      const rowOff = cy * this.cols;
      for (let cx = x0; cx <= x1; cx++) {
        const idx = rowOff + cx;
        if (this.cells[idx] === 1) continue;
        const tileX = this.minX + (cx + 0.5) * FOG_CELL_SIZE;
        const dx = tileX - gx;
        if (dx * dx + dySq <= rSq) {
          this.cells[idx] = 1;
          newlyRevealed.push(idx);
        }
      }
    }
    return newlyRevealed;
  }

  applyRevealedIndices(indices: readonly number[]): boolean {
    if (!this.enabled || indices.length === 0) return false;
    let changed = false;
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i]!;
      if (idx >= 0 && idx < this.cells.length && this.cells[idx] !== 1) {
        this.cells[idx] = 1;
        changed = true;
      }
    }
    return changed;
  }

  exportSnapshot(): FogOfWarSnapshot {
    if (!this.enabled) return { enabled: false, exploredCells: [] };
    const exploredCells: number[] = [];
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === 1) exploredCells.push(i);
    }
    return { enabled: true, exploredCells };
  }

  getExploredFraction(): number {
    if (!this.enabled || this.cells.length === 0) return 1;
    let count = 0;
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === 1) count++;
    }
    return count / this.cells.length;
  }
}
