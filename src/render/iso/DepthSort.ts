export interface DepthSortable {
  readonly id: number;
  vx0: number;
  vx1: number;
  vy0: number;
  vy1: number;
  zOrder: number;
}

/**
 * Topological multi-tile isometric depth sorter.
 *
 * Uses pre-allocated typed arrays so sorting in render/update loops produces zero GC allocations
 * once capacity is warmed up.
 *
 * Given two view-space grid footprints `A = [vx0, vx1) x [vy0, vy1)` and `B`, `A` must be drawn
 * before `B` (`A -> B`) whenever `(A.vx1 <= B.vx0 && A.vy0 < B.vy1) || (A.vy1 <= B.vy0 && A.vx0 < B.vx1)`.
 */
export class DepthSorter {
  private capacity = 0;
  private inDegree = new Int32Array(0);
  private visited = new Uint8Array(0);
  private edgeHead = new Int32Array(0);
  private heap = new Int32Array(0);
  private heapSize = 0;

  private edgeCap = 0;
  private edgeCount = 0;
  private edgeTo = new Int32Array(0);
  private edgeNext = new Int32Array(0);

  private ensureNodeCapacity(n: number): void {
    if (n <= this.capacity) return;
    const nextCap = Math.max(n, Math.max(64, this.capacity * 2));
    this.capacity = nextCap;
    this.inDegree = new Int32Array(nextCap);
    this.visited = new Uint8Array(nextCap);
    this.edgeHead = new Int32Array(nextCap);
    this.heap = new Int32Array(nextCap);
    this.ensureEdgeCapacity(nextCap * 8);
  }

  private ensureEdgeCapacity(needed: number): void {
    if (needed <= this.edgeCap) return;
    const nextCap = Math.max(needed, Math.max(256, this.edgeCap * 2));
    const nextTo = new Int32Array(nextCap);
    const nextLink = new Int32Array(nextCap);
    if (this.edgeCount > 0) {
      nextTo.set(this.edgeTo.subarray(0, this.edgeCount));
      nextLink.set(this.edgeNext.subarray(0, this.edgeCount));
    }
    this.edgeCap = nextCap;
    this.edgeTo = nextTo;
    this.edgeNext = nextLink;
  }

  private addEdge(from: number, to: number): void {
    if (this.edgeCount >= this.edgeCap) {
      this.ensureEdgeCapacity(this.edgeCount + 1);
    }
    const idx = this.edgeCount++;
    this.edgeTo[idx] = to;
    this.edgeNext[idx] = this.edgeHead[from] ?? -1;
    this.edgeHead[from] = idx;
    this.inDegree[to] = (this.inDegree[to] ?? 0) + 1;
  }

  private pushHeap(node: number): void {
    let i = this.heapSize++;
    this.heap[i] = node;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const pVal = this.heap[parent] ?? 0;
      if (pVal <= node) break;
      this.heap[i] = pVal;
      this.heap[parent] = node;
      i = parent;
    }
  }

  private popHeap(): number {
    const top = this.heap[0] ?? 0;
    const lastIdx = --this.heapSize;
    if (lastIdx > 0) {
      const val = this.heap[lastIdx] ?? 0;
      this.heap[0] = val;
      let i = 0;
      while (true) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < lastIdx && (this.heap[left] ?? 0) < (this.heap[smallest] ?? 0)) {
          smallest = left;
        }
        if (right < lastIdx && (this.heap[right] ?? 0) < (this.heap[smallest] ?? 0)) {
          smallest = right;
        }
        if (smallest === i) break;
        const tmp = this.heap[i] ?? 0;
        this.heap[i] = this.heap[smallest] ?? 0;
        this.heap[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }

  /**
   * Computes deterministic `zOrder` (`0..items.length - 1`) for every item in `items`
   * and sorts `items` in place by `zOrder`.
   */
  sort<T extends DepthSortable>(items: T[]): void {
    const n = items.length;
    if (n === 0) return;
    if (n === 1) {
      const only = items[0];
      if (only) only.zOrder = 0;
      return;
    }

    // Pre-sort by isometric depth sum so tie-breaking is deterministic and edges point mostly forward.
    items.sort(comparePrimaryDepth);

    this.ensureNodeCapacity(n);
    this.edgeCount = 0;
    this.heapSize = 0;

    for (let i = 0; i < n; i++) {
      this.inDegree[i] = 0;
      this.visited[i] = 0;
      this.edgeHead[i] = -1;
    }

    for (let i = 0; i < n; i++) {
      const a = items[i];
      if (!a) continue;
      for (let j = i + 1; j < n; j++) {
        const b = items[j];
        if (!b) continue;
        // Skip pairs with identical/overlapping footprints using pre-sort tie-breaker
        const aBeforeB =
          (a.vx1 <= b.vx0 && a.vy0 < b.vy1) || (a.vy1 <= b.vy0 && a.vx0 < b.vx1);
        const bBeforeA =
          (b.vx1 <= a.vx0 && b.vy0 < a.vy1) || (b.vy1 <= a.vy0 && b.vx0 < a.vx1);
        if (aBeforeB && !bBeforeA) {
          this.addEdge(i, j);
        } else if (bBeforeA && !aBeforeB) {
          this.addEdge(j, i);
        }
      }
    }

    for (let i = 0; i < n; i++) {
      if ((this.inDegree[i] ?? 0) === 0) {
        this.pushHeap(i);
      }
    }

    let emitted = 0;
    let fallbackScan = 0;
    while (emitted < n) {
      let u: number;
      if (this.heapSize > 0) {
        u = this.popHeap();
      } else {
        // Fallback cycle breaker if two debug footprints overlap illegally
        while (fallbackScan < n && (this.visited[fallbackScan] ?? 0) !== 0) {
          fallbackScan++;
        }
        u = fallbackScan;
      }

      if ((this.visited[u] ?? 0) !== 0) continue;
      this.visited[u] = 1;
      const item = items[u];
      if (item) item.zOrder = emitted;
      emitted++;

      let edge = this.edgeHead[u] ?? -1;
      while (edge !== -1) {
        const v = this.edgeTo[edge] ?? 0;
        const deg = (this.inDegree[v] ?? 0) - 1;
        this.inDegree[v] = deg;
        if (deg === 0 && (this.visited[v] ?? 0) === 0) {
          this.pushHeap(v);
        }
        edge = this.edgeNext[edge] ?? -1;
      }
    }

    items.sort(compareZOrder);
  }
}

function comparePrimaryDepth(a: DepthSortable, b: DepthSortable): number {
  const da = a.vx0 + a.vy0;
  const db = b.vx0 + b.vy0;
  if (da !== db) return da - db;
  if (a.vx0 !== b.vx0) return a.vx0 - b.vx0;
  if (a.vy0 !== b.vy0) return a.vy0 - b.vy0;
  return a.id - b.id;
}

function compareZOrder(a: DepthSortable, b: DepthSortable): number {
  return a.zOrder - b.zOrder;
}
