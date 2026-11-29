import { BUILDINGS } from '../../shared/constants';
import type { BuildingInstanceData } from '../../shared/types';
import type { WorldGrid } from '../world/Grid';

const DIRS_4: readonly [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

const DIRS_8: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

const PASSABLE_LAND_BUILDINGS = new Set<number>([
  BUILDINGS.TRAIL,
  BUILDINGS.GRAVEL_PATH,
  BUILDINGS.TREE,
  BUILDINGS.AMBIENT,
]);

export function isWalkableLandTile(
  grid: WorldGrid,
  gx: number,
  gy: number,
  buildings?: ReadonlyMap<number, BuildingInstanceData>,
): boolean {
  if (grid.getIslandId(gx, gy) < 0) return false;
  const bid = grid.getBuildingIdAt(gx, gy);
  if (bid <= 0 || grid.isRoad(gx, gy)) return true;
  if (!buildings) return false;
  const b = buildings.get(bid);
  return Boolean(b && PASSABLE_LAND_BUILDINGS.has(b.buildingId));
}

export function findNearestWalkableLandTile(
  grid: WorldGrid,
  tx: number,
  ty: number,
  maxRadius = 6,
  buildings?: ReadonlyMap<number, BuildingInstanceData>,
): [number, number] | null {
  if (isWalkableLandTile(grid, tx, ty, buildings)) return [tx, ty];
  let best: [number, number] | null = null;
  let bestDist = Infinity;
  for (let r = 1; r <= maxRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (!isWalkableLandTile(grid, nx, ny, buildings)) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) {
          bestDist = d;
          best = [nx, ny];
        }
      }
    }
    if (best) return best;
  }
  return null;
}

class MinNodeHeap {
  private nodes = new Int32Array(256);
  private priorities = new Float64Array(256);
  size = 0;

  clear(): void {
    this.size = 0;
  }

  push(node: number, priority: number): void {
    if (this.size >= this.nodes.length) {
      const nextCap = this.nodes.length * 2;
      const nextNodes = new Int32Array(nextCap);
      const nextPrio = new Float64Array(nextCap);
      nextNodes.set(this.nodes);
      nextPrio.set(this.priorities);
      this.nodes = nextNodes;
      this.priorities = nextPrio;
    }
    let i = this.size++;
    this.nodes[i] = node;
    this.priorities[i] = priority;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((this.priorities[parent] ?? 0) <= priority) break;
      this.nodes[i] = this.nodes[parent] ?? 0;
      this.priorities[i] = this.priorities[parent] ?? 0;
      this.nodes[parent] = node;
      this.priorities[parent] = priority;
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
 * Reusable typed-array A* pathfinder for:
 * 1) Shortest path along the built road network (`findRoadPath`)
 * 2) Minimal-turn drag-line road planning (`findRoadLine`)
 */
export class RoadPathfinder {
  private capacity = 0;
  private gScore = new Float64Array(0);
  private parent = new Int32Array(0);
  private closed = new Uint8Array(0);
  private visitedStamp = new Int32Array(0);
  private stamp = 0;
  private readonly heap = new MinNodeHeap();

  private ensureStateCapacity(states: number): void {
    if (states > this.capacity) {
      this.capacity = states;
      this.gScore = new Float64Array(states);
      this.parent = new Int32Array(states);
      this.closed = new Uint8Array(states);
      this.visitedStamp = new Int32Array(states);
      this.stamp = 1;
    } else {
      this.stamp++;
      if (this.stamp >= 0x7fffffff) {
        this.visitedStamp.fill(0);
        this.stamp = 1;
      }
    }
  }

  /** Finds a shortest 4-connected path on built road tiles (`grid.isRoad`). */
  findRoadPath(
    grid: WorldGrid,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
  ): Array<[number, number]> | null {
    if (!grid.isRoad(startX, startY) || !grid.isRoad(endX, endY)) return null;
    if (startX === endX && startY === endY) return [[startX, startY]];

    const total = grid.width * grid.height;
    this.ensureStateCapacity(total);
    this.heap.clear();

    const s = this.stamp;
    const startIdx = grid.indexOf(startX, startY);
    const endIdx = grid.indexOf(endX, endY);

    this.visitedStamp[startIdx] = s;
    this.gScore[startIdx] = 0;
    this.parent[startIdx] = -1;
    this.closed[startIdx] = 0;
    this.heap.push(startIdx, Math.abs(endX - startX) + Math.abs(endY - startY));

    while (this.heap.size > 0) {
      const cur = this.heap.pop();
      if (cur === endIdx) {
        return this.reconstructSimple(grid, endIdx);
      }
      if ((this.closed[cur] ?? 0) === 1) continue;
      this.closed[cur] = 1;

      const cx = grid.minX + (cur % grid.width);
      const cy = grid.minY + Math.floor(cur / grid.width);
      const nextG = (this.gScore[cur] ?? 0) + 1;

      for (let d = 0; d < 4; d++) {
        const dir = DIRS_4[d];
        if (!dir) continue;
        const nx = cx + dir[0];
        const ny = cy + dir[1];
        if (!grid.isRoad(nx, ny)) continue;

        const nIdx = grid.indexOf(nx, ny);
        if ((this.visitedStamp[nIdx] ?? 0) === s && (this.closed[nIdx] ?? 0) === 1) continue;

        if ((this.visitedStamp[nIdx] ?? 0) !== s || nextG < (this.gScore[nIdx] ?? Infinity)) {
          this.visitedStamp[nIdx] = s;
          this.closed[nIdx] = 0;
          this.gScore[nIdx] = nextG;
          this.parent[nIdx] = cur;
          const h = Math.abs(endX - nx) + Math.abs(endY - ny);
          this.heap.push(nIdx, nextG + h);
        }
      }
    }

    return null;
  }

  /**
   * Minimal-turn A* for dragging roads between `(startX, startY)` and `(endX, endY)`.
   * State encodes `(tileIdx * 2 + axis)`, where `axis = 0` (X move) or `1` (Y move).
   */
  findRoadLine(
    grid: WorldGrid,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    canBuildRoadAt: (x: number, y: number) => boolean,
    preferAxisFirst: 0 | 1 = 0,
  ): Array<[number, number]> | null {
    if (!grid.inBounds(startX, startY) || !grid.inBounds(endX, endY)) return null;
    if (!canBuildRoadAt(startX, startY) || !canBuildRoadAt(endX, endY)) return null;
    if (startX === endX && startY === endY) return [[startX, startY]];

    const states = grid.width * grid.height * 2;
    this.ensureStateCapacity(states);
    this.heap.clear();

    const s = this.stamp;
    const startTile = grid.indexOf(startX, startY);
    const endTile = grid.indexOf(endX, endY);
    const h0 = Math.abs(endX - startX) + Math.abs(endY - startY);

    for (let axis = 0; axis < 2; axis++) {
      const state = startTile * 2 + axis;
      const tieBias = axis === preferAxisFirst ? 0 : 0.01;
      this.visitedStamp[state] = s;
      this.closed[state] = 0;
      this.gScore[state] = tieBias;
      this.parent[state] = -1;
      this.heap.push(state, h0 + tieBias);
    }

    while (this.heap.size > 0) {
      const curState = this.heap.pop();
      const curTile = curState >> 1;
      const curAxis = curState & 1;

      if (curTile === endTile) {
        return this.reconstructAxis(grid, curState);
      }
      if ((this.closed[curState] ?? 0) === 1) continue;
      this.closed[curState] = 1;

      const cx = grid.minX + (curTile % grid.width);
      const cy = grid.minY + Math.floor(curTile / grid.width);
      const curG = this.gScore[curState] ?? 0;

      for (let d = 0; d < 4; d++) {
        const dir = DIRS_4[d];
        if (!dir) continue;
        const nx = cx + dir[0];
        const ny = cy + dir[1];
        if (!canBuildRoadAt(nx, ny)) continue;

        const nextAxis = dir[0] !== 0 ? 0 : 1;
        const turnPenalty = nextAxis !== curAxis ? 0.25 : 0;
        const nextG = curG + 1 + turnPenalty;
        const nextState = grid.indexOf(nx, ny) * 2 + nextAxis;

        if ((this.visitedStamp[nextState] ?? 0) === s && (this.closed[nextState] ?? 0) === 1) {
          continue;
        }
        if ((this.visitedStamp[nextState] ?? 0) !== s || nextG < (this.gScore[nextState] ?? Infinity)) {
          this.visitedStamp[nextState] = s;
          this.closed[nextState] = 0;
          this.gScore[nextState] = nextG;
          this.parent[nextState] = curState;
          const h = Math.abs(endX - nx) + Math.abs(endY - ny);
          this.heap.push(nextState, nextG + h);
        }
      }
    }

    return null;
  }

  /** Finds an 8-directional walkable land path across an island (avoiding solid structures). */
  findLandPath(
    grid: WorldGrid,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    buildings?: ReadonlyMap<number, BuildingInstanceData>,
  ): Array<[number, number]> | null {
    const sx = Math.round(startX);
    const sy = Math.round(startY);
    const ex = Math.round(endX);
    const ey = Math.round(endY);
    if (!isWalkableLandTile(grid, sx, sy, buildings) || !isWalkableLandTile(grid, ex, ey, buildings)) {
      return null;
    }
    if (sx === ex && sy === ey) return [[sx, sy]];

    const total = grid.width * grid.height;
    this.ensureStateCapacity(total);
    this.heap.clear();

    const s = this.stamp;
    const startIdx = grid.indexOf(sx, sy);
    const endIdx = grid.indexOf(ex, ey);
    this.visitedStamp[startIdx] = s;
    this.gScore[startIdx] = 0;
    this.parent[startIdx] = -1;
    this.closed[startIdx] = 0;
    this.heap.push(startIdx, Math.hypot(ex - sx, ey - sy));

    while (this.heap.size > 0) {
      const cur = this.heap.pop();
      if (cur === endIdx) return this.reconstructSimple(grid, endIdx);
      if ((this.closed[cur] ?? 0) === 1) continue;
      this.closed[cur] = 1;

      const cx = grid.minX + (cur % grid.width);
      const cy = grid.minY + Math.floor(cur / grid.width);
      const curG = this.gScore[cur] ?? 0;

      for (let d = 0; d < 8; d++) {
        const dir = DIRS_8[d];
        if (!dir) continue;
        const nx = cx + dir[0];
        const ny = cy + dir[1];
        if (!isWalkableLandTile(grid, nx, ny, buildings)) continue;
        if (dir[0] !== 0 && dir[1] !== 0) {
          if (!isWalkableLandTile(grid, cx + dir[0], cy, buildings) || !isWalkableLandTile(grid, cx, cy + dir[1], buildings)) {
            continue;
          }
        }
        const nIdx = grid.indexOf(nx, ny);
        if ((this.visitedStamp[nIdx] ?? 0) === s && (this.closed[nIdx] ?? 0) === 1) continue;
        const nextG = curG + dir[2];
        if ((this.visitedStamp[nIdx] ?? 0) !== s || nextG < (this.gScore[nIdx] ?? Infinity)) {
          this.visitedStamp[nIdx] = s;
          this.closed[nIdx] = 0;
          this.gScore[nIdx] = nextG;
          this.parent[nIdx] = cur;
          const adx = Math.abs(ex - nx);
          const ady = Math.abs(ey - ny);
          const h = adx + ady + (Math.SQRT2 - 2) * Math.min(adx, ady);
          this.heap.push(nIdx, nextG + h);
        }
      }
    }
    return null;
  }

  private reconstructSimple(grid: WorldGrid, endIdx: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    let cur = endIdx;
    while (cur !== -1) {
      const x = grid.minX + (cur % grid.width);
      const y = grid.minY + Math.floor(cur / grid.width);
      out.push([x, y]);
      cur = this.parent[cur] ?? -1;
    }
    out.reverse();
    return out;
  }

  private reconstructAxis(grid: WorldGrid, endState: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    let cur = endState;
    while (cur !== -1) {
      const tileIdx = cur >> 1;
      const x = grid.minX + (tileIdx % grid.width);
      const y = grid.minY + Math.floor(tileIdx / grid.width);
      out.push([x, y]);
      cur = this.parent[cur] ?? -1;
    }
    out.reverse();
    return out;
  }
}
