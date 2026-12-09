import { Container, Matrix, Sprite, Texture } from 'pixi.js';
import type { CameraRotation } from '../shared/constants';
import { FOG_CELL_SIZE, type FogOfWarGrid } from '../shared/fogOfWar';
import { gridToScreen } from './iso/IsoMath';

const PX_PER_CELL = 6;
const PAD_CELLS = 2;

function hash2d(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise2d(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2d(ix, iy);
  const b = hash2d(ix + 1, iy);
  const c = hash2d(ix, iy + 1);
  const d = hash2d(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbmCloud(x: number, y: number): number {
  return (
    smoothNoise2d(x, y) * 0.54 +
    smoothNoise2d(x * 2.07 + 13.4, y * 2.07 + 7.1) * 0.30 +
    smoothNoise2d(x * 4.21 + 29.7, y * 4.21 + 19.3) * 0.16
  );
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Separable horizontal + vertical box blur on a Float32Array.
 * Running two passes approximates a silky Gaussian falloff with zero browser-filter quirks.
 */
function boxBlurPass(src: Float32Array, tmp: Float32Array, dst: Float32Array, w: number, h: number, radius: number): void {
  const inv = 1 / (radius * 2 + 1);
  // Horizontal
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      const sx = dx < 0 ? 0 : dx >= w ? w - 1 : dx;
      sum += src[row + sx]!;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum * inv;
      const outX = x - radius < 0 ? 0 : x - radius;
      const inX = x + radius + 1 >= w ? w - 1 : x + radius + 1;
      sum += src[row + inX]! - src[row + outX]!;
    }
  }
  // Vertical
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const sy = dy < 0 ? 0 : dy >= h ? h - 1 : dy;
      sum += tmp[sy * w + x]!;
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum * inv;
      const outY = y - radius < 0 ? 0 : y - radius;
      const inY = y + radius + 1 >= h ? h - 1 : y + radius + 1;
      sum += tmp[inY * w + x]! - tmp[outY * w + x]!;
    }
  }
}

/**
 * Renders atmospheric, 100 % opaque cloud-bank Fog of War using a single GPU-filtered Sprite
 * projected with the exact isometric affine matrix (`grid -> screen`).
 *
 * - Every unexplored cell has `alpha = 1.0` (completely impossible to see through).
 * - A 2-pass blurred + FBM-modulated cloud frontier fades smoothly into the explored rim,
 *   producing soft Anno-style maritime mist with zero hard edges or geometric artifacts.
 */
export class FogOfWarLayer {
  private readonly container = new Container({ label: 'fog-of-war' });
  private sprite: Sprite | null = null;
  private texture: Texture | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private imgData: ImageData | null = null;

  private grid: FogOfWarGrid | null = null;
  private rotation: CameraRotation = 45;

  private texW = 0;
  private texH = 0;
  private cloudField: Float32Array | null = null;
  private detailField: Float32Array | null = null;
  private rawBuf: Float32Array | null = null;
  private tmpBuf: Float32Array | null = null;
  private blurBuf: Float32Array | null = null;

  private readonly p0 = { x: 0, y: 0 };
  private readonly px = { x: 0, y: 0 };
  private readonly py = { x: 0, y: 0 };

  constructor(parent: Container) {
    parent.addChild(this.container);
  }

  setGrid(grid: FogOfWarGrid | null, rot: CameraRotation): void {
    this.grid = grid;
    this.rotation = rot;
    if (!grid || !grid.enabled) {
      if (this.sprite) this.sprite.visible = false;
      return;
    }
    this.ensureBuffers(grid);
    this.rebuildTexture();
    this.updateTransform();
  }

  setRotation(rot: CameraRotation): void {
    if (rot === this.rotation) return;
    this.rotation = rot;
    this.updateTransform();
  }

  applyRevealed(indices: readonly number[]): void {
    if (!this.grid || !this.grid.enabled || indices.length === 0) return;
    if (this.grid.applyRevealedIndices(indices)) {
      this.rebuildTexture();
    }
  }

  clear(): void {
    this.grid = null;
    if (this.sprite) {
      this.sprite.visible = false;
    }
  }

  private ensureBuffers(g: FogOfWarGrid): void {
    if (typeof document === 'undefined') return;
    const w = (g.cols + PAD_CELLS * 2) * PX_PER_CELL;
    const h = (g.rows + PAD_CELLS * 2) * PX_PER_CELL;
    if (this.texW === w && this.texH === h && this.canvas && this.sprite) {
      return;
    }

    this.texW = w;
    this.texH = h;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this.canvas = canvas;
    this.ctx = ctx;
    this.imgData = ctx.createImageData(w, h);

    const len = w * h;
    this.rawBuf = new Float32Array(len);
    this.tmpBuf = new Float32Array(len);
    this.blurBuf = new Float32Array(len);

    // Precompute smooth multi-octave cloud fields once per map size
    const cloud = new Float32Array(len);
    const detail = new Float32Array(len);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const ny = y * 0.045;
      const dy = y * 0.11;
      for (let x = 0; x < w; x++) {
        cloud[row + x] = fbmCloud(x * 0.045, ny);
        detail[row + x] = fbmCloud(x * 0.11 + 41.2, dy + 17.8);
      }
    }
    this.cloudField = cloud;
    this.detailField = detail;

    if (this.sprite) {
      this.container.removeChild(this.sprite);
      this.sprite.destroy();
    }
    if (this.texture) {
      this.texture.destroy(true);
    }

    const tex = Texture.from({ resource: canvas, scaleMode: 'linear' });
    const spr = new Sprite(tex);
    spr.label = 'fog-of-war-sprite';
    this.texture = tex;
    this.sprite = spr;
    this.container.addChild(spr);
  }

  private rebuildTexture(): void {
    const g = this.grid;
    if (
      !g ||
      !g.enabled ||
      !this.ctx ||
      !this.imgData ||
      !this.rawBuf ||
      !this.tmpBuf ||
      !this.blurBuf ||
      !this.cloudField ||
      !this.detailField ||
      !this.texture ||
      !this.sprite
    ) {
      return;
    }

    const w = this.texW;
    const h = this.texH;
    const raw = this.rawBuf;
    const tmp = this.tmpBuf;
    const blur = this.blurBuf;
    const cloud = this.cloudField;
    const detail = this.detailField;

    // 1) Rasterize unexplored cells into the grid-space density buffer (with outer padding = unexplored)
    for (let py = 0; py < h; py++) {
      const cy = Math.floor(py / PX_PER_CELL) - PAD_CELLS;
      const row = py * w;
      const inY = cy >= 0 && cy < g.rows;
      const cellRow = cy * g.cols;
      for (let px = 0; px < w; px++) {
        const cx = Math.floor(px / PX_PER_CELL) - PAD_CELLS;
        const explored = inY && cx >= 0 && cx < g.cols && g.cells[cellRow + cx] === 1;
        raw[row + px] = explored ? 0 : 1;
      }
    }

    // 2) Two separable box-blur passes create a silky, isotropic Gaussian falloff
    boxBlurPass(raw, tmp, blur, w, h, 4);
    boxBlurPass(blur, tmp, raw, w, h, 4);
    // `raw` now holds the double-blurred fog density in [0..1]

    // 3) Shade organic maritime cloud banks:
    //    - Interior unexplored (density >= 0.48): alpha = 255 (100 % opaque, nothing can shine through)
    //      with subtle billowing slate-blue / silver-grey cloud billows so it looks like rich fog.
    //    - Frontier (density 0.06 .. 0.48): FBM-modulated soft mist fading seamlessly onto explored tiles.
    const data = this.imgData.data;
    const len = w * h;
    for (let i = 0; i < len; i++) {
      const d = raw[i]!;
      const c = cloud[i]!;
      const dt = detail[i]!;

      // Modulate the frontier organically with cloud noise while guaranteeing 100 % opacity even on unexplored corners
      const modulated = d + (c - 0.5) * 0.20 + (dt - 0.5) * 0.08;
      const alphaF = smoothstep(0.04, 0.34, modulated);

      const off = i * 4;
      if (alphaF <= 0.004) {
        data[off] = 0;
        data[off + 1] = 0;
        data[off + 2] = 0;
        data[off + 3] = 0;
        continue;
      }

      // Billowing cloud texture: deeper slate-navy in troughs, soft misty silver-blue on cloud crests,
      // and slightly brighter maritime mist right along the translucent frontier.
      const billow = c * 0.65 + dt * 0.35;
      const rimGlow = (1 - smoothstep(0.30, 0.80, d)) * 0.42;
      const brightness = Math.min(1, billow * 0.85 + rimGlow);

      // Deep nautical cloud palette (#182838 troughs -> #6b849b crests -> #a8bfd2 misty edge)
      const r = Math.round(24 + brightness * 112);
      const gCol = Math.round(40 + brightness * 124);
      const b = Math.round(56 + brightness * 134);

      data[off] = r;
      data[off + 1] = gCol;
      data[off + 2] = b;
      data[off + 3] = Math.round(alphaF * 255);
    }

    this.ctx.putImageData(this.imgData, 0, 0);
    this.texture.source.update();
    this.sprite.visible = true;
  }

  private updateTransform(): void {
    const g = this.grid;
    if (!g || !g.enabled || !this.sprite) return;

    const rot = this.rotation;
    const tilesPerPx = FOG_CELL_SIZE / PX_PER_CELL;
    const originX = g.minX - PAD_CELLS * FOG_CELL_SIZE - 0.5;
    const originY = g.minY - PAD_CELLS * FOG_CELL_SIZE - 0.5;

    gridToScreen(originX, originY, rot, this.p0);
    gridToScreen(originX + tilesPerPx, originY, rot, this.px);
    gridToScreen(originX, originY + tilesPerPx, rot, this.py);

    const a = this.px.x - this.p0.x;
    const b = this.px.y - this.p0.y;
    const c = this.py.x - this.p0.x;
    const d = this.py.y - this.p0.y;

    this.sprite.setFromMatrix(new Matrix(a, b, c, d, this.p0.x, this.p0.y));
  }
}
