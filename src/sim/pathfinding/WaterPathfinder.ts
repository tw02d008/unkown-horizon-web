import { GROUND_ID } from '../../shared/constants';
import type { WorldGrid } from '../world/Grid';

const OCEAN_BORDER = 12;
const SQRT2 = Math.SQRT2;
const OCTILE_SCALE = SQRT2 - 1;

const DIRS_8: readonly [number, number, number][] = [
  [0, -1, 1],
  [1, 0, 1],
  [0, 1, 1],
  [-1, 0, 1],
  [1, -1, SQRT2],
  [1, 1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
];

class WaterHeap {
  private nodes = new Int32Array(512);
  private priorities = new Float64Array(512);
  size = 0;

  clear(): void {
    this.size = 0;
  }

  push(node: number, prio: number): void {
    if (this.size >= this.nodes.length) {
      const cap = this.nodes.length * 2;
      const nn = new Int32Array(cap);
      const np = new Float64Array(cap);
      nn.set(this.nodes);
      np.set(this.priorities);
      this.nodes = nn;
      this.priorities = np;
    }
    let i = this.size++;
    this.nodes[i] = node;
    this.priorities[i] = prio;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((this.priorities[parent] ?? 0) <= prio) break;
      this.nodes[i] = this.nodes[parent] ?? 0;
      this.priorities[i] = this.priorities[parent] ?? 0;
      this.nodes[parent] = node;
      this.priorities[parent] = prio;
      i = parent;
    }
  }

  pop(): number {
    const top = this.nodes[0] ?? 0;
    const last = --this.size;
    if (last > 0) {
      const node = this.nodes[last] ?? 0;
      const prio = this.priorities[last] ?? 0;
      this.nodes[0] = node;
      this.priorities[0] = prio;
      let i = 0;
      while (true) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < last && (this.priorities[left] ?? Infinity) < (this.priorities[smallest] ?? Infinity)) {
          smallest = left;
        }
        if (right < last && (this.priorities[right] ?? Infinity) < (this.priorities[smallest] ?? Infinity)) {
          smallest = right;
        }
        if (smallest === i) break;
        const sn = this.nodes[smallest] ?? 0;
        const sp = this.priorities[smallest] ?? 0;
        this.nodes[smallest] = this.nodes[i] ?? 0;
        this.priorities[smallest] = this.priorities[i] ?? 0;
        this.nodes[i] = sn;
        this.priorities[i] = sp;
        i = smallest;
      }
    }
    return top;
  }
}

/**
 * 8-directional A* water pathfinder for ships across padded ocean + coastal tiles.
 * Prevents diagonal corner-cutting across land tiles and reuses typed arrays for zero GC churn.
 */
export class WaterPathfinder {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
  private readonly total: number;
  private readonly gScore: Float64Array;
  private readonly parent: Int32Array;
  private readonly closed: Uint8Array;
  private readonly visitedStamp: Int32Array;
  private stamp = 0;
  private readonly heap = new WaterHeap();

  constructor(grid: WorldGrid) {
    this.minX = grid.minX - OCEAN_BORDER;
    this.minY = grid.minY - OCEAN_BORDER;
    this.width = grid.width + OCEAN_BORDER * 2;
    this.height = grid.height + OCEAN_BORDER * 2;
    this.total = this.width * this.height;
    this.gScore = new Float64Array(this.total);
    this.parent = new Int32Array(this.total);
    this.closed = new Uint8Array(this.total);
    this.visitedStamp = new Int32Array(this.total);
  }

  inBounds(x: number, y: number): boolean {
    return (
      x >= this.minX &&
      y >= this.minY &&
      x < this.minX + this.width &&
      y < this.minY + this.height
    );
  }

  isNavigable(grid: WorldGrid, x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    if (!grid.inBounds(x, y)) return true;
    const islandId = grid.getIslandId(x, y);
    if (islandId < 0) return true;
    if (grid.getBuildingIdAt(x, y) > 0) return false;
    const g = grid.groundIds[grid.indexOf(x, y)] ?? -1;
    return (
      g === GROUND_ID.DEEP_WATER ||
      g === GROUND_ID.SHALLOW_DEEP ||
      g === GROUND_ID.SHALLOW_WATER
    );
  }

  /** Finds a navigable water tile closest to `(tx, ty)` within `maxRadius`. */
  findNearestDockTile(
    grid: WorldGrid,
    tx: number,
    ty: number,
    maxRadius = 6,
  ): [number, number] | null {
    if (this.isNavigable(grid, tx, ty)) return [tx, ty];
    let bestX = 0;
    let bestY = 0;
    let bestDistSq = Infinity;
    for (let r = 1; r <= maxRadius; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = tx + dx;
          const y = ty + dy;
          if (!this.isNavigable(grid, x, y)) continue;
          const dSq = dx * dx + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestX = x;
            bestY = y;
          }
        }
      }
      if (bestDistSq < Infinity) return [bestX, bestY];
    }
    return null;
  }

  findPath(
    grid: WorldGrid,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
  ): Array<[number, number]> | null {
    const sx = Math.round(startX);
    const sy = Math.round(startY);
    const ex = Math.round(endX);
    const ey = Math.round(endY);
    if (!this.isNavigable(grid, sx, sy) || !this.isNavigable(grid, ex, ey)) return null;
    if (sx === ex && sy === ey) return [[sx, sy]];

    this.stamp++;
    if (this.stamp >= 0x7fffffff) {
      this.visitedStamp.fill(0);
      this.stamp = 1;
    }
    this.heap.clear();

    const s = this.stamp;
    const startIdx = this.indexOf(sx, sy);
    const endIdx = this.indexOf(ex, ey);

    this.visitedStamp[startIdx] = s;
    this.closed[startIdx] = 0;
    this.gScore[startIdx] = 0;
    this.parent[startIdx] = -1;
    this.heap.push(startIdx, octile(sx, sy, ex, ey));

    while (this.heap.size > 0) {
      const cur = this.heap.pop();
      if (cur === endIdx) {
        return this.reconstruct(endIdx);
      }
      if ((this.closed[cur] ?? 0) === 1) continue;
      this.closed[cur] = 1;

      const cx = this.minX + (cur % this.width);
      const cy = this.minY + Math.floor(cur / this.width);
      const curG = this.gScore[cur] ?? 0;

      for (let d = 0; d < 8; d++) {
        const dir = DIRS_8[d];
        if (!dir) continue;
        const dx = dir[0];
        const dy = dir[1];
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.isNavigable(grid, nx, ny)) continue;
        if (dx !== 0 && dy !== 0) {
          if (!this.isNavigable(grid, cx + dx, cy) || !this.isNavigable(grid, cx, cy + dy)) {
            continue;
          }
        }

        const nIdx = this.indexOf(nx, ny);
        if ((this.visitedStamp[nIdx] ?? 0) === s && (this.closed[nIdx] ?? 0) === 1) continue;

        const nextG = curG + dir[2];
        if ((this.visitedStamp[nIdx] ?? 0) !== s || nextG < (this.gScore[nIdx] ?? Infinity)) {
          this.visitedStamp[nIdx] = s;
          this.closed[nIdx] = 0;
          this.gScore[nIdx] = nextG;
          this.parent[nIdx] = cur;
          this.heap.push(nIdx, nextG + octile(nx, ny, ex, ey));
        }
      }
    }

    return null;
  }

  private indexOf(x: number, y: number): number {
    return (y - this.minY) * this.width + (x - this.minX);
  }

  private reconstruct(endIdx: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    let cur = endIdx;
    while (cur !== -1) {
      const x = this.minX + (cur % this.width);
      const y = this.minY + Math.floor(cur / this.width);
      out.push([x, y]);
      cur = this.parent[cur] ?? -1;
    }
    out.reverse();
    return out;
  }
}

function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  return dx > dy ? dx + OCTILE_SCALE * dy : dy + OCTILE_SCALE * dx;
}
