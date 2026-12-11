import { BUILDINGS, FACTIONS, FACTION_COLORS, GROUND_ID, isHumanFaction } from '../shared/constants';
import { FOG_CELL_SIZE, type FogOfWarGrid } from '../shared/fogOfWar';
import type { ActiveFireInfo, BuildingInstanceData, MapData, ShipSummary } from '../shared/types';

export interface MinimapCallbacks {
  onNavigateGrid: (gx: number, gy: number) => void;
}

/**
 * Interactive 2D tactical minimap rendering cached terrain, settlement territories,
 * buildings, ships, fires, Fog of War, and current camera viewport center with click/drag navigation.
 */
export class Minimap {
  private readonly boxEl = document.getElementById('minimap-box');
  private readonly toggleBtn = document.getElementById('btn-minimap-toggle') as HTMLButtonElement | null;
  private readonly canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement | null;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly baseCanvas: HTMLCanvasElement | null;
  private readonly baseCtx: CanvasRenderingContext2D | null;
  private map: MapData | null = null;
  private fogGrid: FogOfWarGrid | null = null;
  private buildings: ReadonlyMap<number, BuildingInstanceData> | null = null;
  private ships: readonly ShipSummary[] = [];
  private activeFires: readonly ActiveFireInfo[] = [];
  private localPlayerId: number = FACTIONS.PLAYER;
  private readonly mapPings: Array<{ x: number; y: number; color: string; expiresAt: number }> = [];
  private camCenterX = 0;
  private camCenterY = 0;
  private callbacks: MinimapCallbacks | null = null;
  private dragging = false;
  private activePointerId: number | null = null;
  private collapsed = false;

  constructor() {
    this.ctx = this.canvas?.getContext('2d') ?? null;
    if (typeof document !== 'undefined') {
      this.baseCanvas = document.createElement('canvas');
      this.baseCanvas.width = this.canvas?.width ?? 160;
      this.baseCanvas.height = this.canvas?.height ?? 160;
      this.baseCtx = this.baseCanvas.getContext('2d');
    } else {
      this.baseCanvas = null;
      this.baseCtx = null;
    }
  }

  setLocalPlayerId(ownerId: number): void {
    this.localPlayerId = ownerId;
    this.render();
  }

  addMapPing(x: number, y: number, color: string): void {
    this.mapPings.push({ x, y, color, expiresAt: Date.now() + 6500 });
    this.render();
  }

  setFogGrid(fog: FogOfWarGrid | null): void {
    this.fogGrid = fog;
    this.render();
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.boxEl?.classList.toggle('collapsed', collapsed);
    if (this.toggleBtn) {
      this.toggleBtn.textContent = collapsed ? '🧭 Karte' : '▾';
      this.toggleBtn.title = collapsed ? 'Taktikkarte einblenden' : 'Taktikkarte einklappen';
    }
    if (!collapsed) this.render();
  }

  isCollapsed(): boolean {
    return this.collapsed;
  }

  bind(callbacks: MinimapCallbacks): void {
    this.callbacks = callbacks;
    if (this.toggleBtn) {
      this.toggleBtn.onclick = () => this.setCollapsed(!this.collapsed);
    }
    if (!this.canvas) return;

    const handlePointer = (e: PointerEvent): void => {
      if (!this.map || !this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const gx = this.map.bounds.minX + nx * this.map.bounds.width;
      const gy = this.map.bounds.minY + ny * this.map.bounds.height;
      this.callbacks?.onNavigateGrid(gx, gy);
    };

    const endDrag = (e: PointerEvent): void => {
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
      this.dragging = false;
      this.activePointerId = null;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      this.dragging = true;
      this.activePointerId = e.pointerId;
      try {
        this.canvas?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures on synthetic events
      }
      handlePointer(e);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging || (this.activePointerId !== null && e.pointerId !== this.activePointerId)) return;
      e.preventDefault();
      handlePointer(e);
    });
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    window.addEventListener('pointerup', endDrag);
  }

  setMap(map: MapData): void {
    this.map = map;
    if (!this.baseCanvas || !this.baseCtx) return;

    const w = this.baseCanvas.width;
    const h = this.baseCanvas.height;
    this.baseCtx.fillStyle = '#0d263e';
    this.baseCtx.fillRect(0, 0, w, h);

    const scaleX = w / Math.max(1, map.bounds.width);
    const scaleY = h / Math.max(1, map.bounds.height);
    const cellW = Math.max(1.5, Math.ceil(scaleX));
    const cellH = Math.max(1.5, Math.ceil(scaleY));

    for (let i = 0; i < map.tiles.length; i++) {
      const t = map.tiles[i];
      if (!t) continue;
      const [gx, gy, groundId] = t;
      const px = Math.floor((gx - map.bounds.minX) * scaleX);
      const py = Math.floor((gy - map.bounds.minY) * scaleY);
      if (groundId === GROUND_ID.SHALLOW_WATER || groundId === GROUND_ID.SHALLOW_DEEP) {
        this.baseCtx.fillStyle = '#1d4d73';
      } else if (groundId === GROUND_ID.BEACH || groundId === GROUND_ID.BEACH_SHALLOW) {
        this.baseCtx.fillStyle = '#bfa878';
      } else if (groundId === GROUND_ID.GRASS || groundId === GROUND_ID.GRASS_BEACH) {
        this.baseCtx.fillStyle = '#3b6d37';
      } else {
        continue;
      }
      this.baseCtx.fillRect(px, py, cellW, cellH);
    }
    this.render();
  }

  updateWorld(
    buildings: ReadonlyMap<number, BuildingInstanceData>,
    ships: readonly ShipSummary[],
    activeFires: readonly ActiveFireInfo[],
  ): void {
    this.buildings = buildings;
    this.ships = ships;
    this.activeFires = activeFires;
    this.render();
  }

  updateCameraCenter(gx: number, gy: number): void {
    if (Math.abs(gx - this.camCenterX) < 0.8 && Math.abs(gy - this.camCenterY) < 0.8) return;
    this.camCenterX = gx;
    this.camCenterY = gy;
    this.render();
  }

  private render(): void {
    if (!this.canvas || !this.ctx || !this.baseCanvas || !this.map) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const scaleX = w / Math.max(1, this.map.bounds.width);
    const scaleY = h / Math.max(1, this.map.bounds.height);

    this.ctx.drawImage(this.baseCanvas, 0, 0);

    if (this.buildings) {
      for (const b of this.buildings.values()) {
        if (b.buildingId === BUILDINGS.AMBIENT || b.buildingId === BUILDINGS.FISH_DEPOSIT) continue;
        const px = Math.floor((b.x - this.map.bounds.minX) * scaleX);
        const py = Math.floor((b.y - this.map.bounds.minY) * scaleY);
        const bw = Math.max(2, Math.ceil(b.sizeX * scaleX));
        const bh = Math.max(2, Math.ceil(b.sizeY * scaleY));

        if (b.ownerId === this.localPlayerId) {
          this.ctx.fillStyle = b.buildingId === BUILDINGS.WAREHOUSE ? '#f4d35e' : '#60a5fa';
        } else if (isHumanFaction(b.ownerId)) {
          this.ctx.fillStyle = FACTION_COLORS[b.ownerId]?.hex ?? '#e63946';
        } else if (b.ownerId === FACTIONS.AI_OPPONENT) {
          this.ctx.fillStyle = '#c084fc';
        } else if (b.ownerId === FACTIONS.AI_OPPONENT_2) {
          this.ctx.fillStyle = '#fb923c';
        } else if (b.ownerId === FACTIONS.PIRATES) {
          this.ctx.fillStyle = '#ef4444';
        } else if (b.buildingId === BUILDINGS.MOUNTAIN) {
          this.ctx.fillStyle = '#64748b';
        } else if (b.buildingId === BUILDINGS.TREE) {
          this.ctx.fillStyle = '#244d21';
        } else {
          continue;
        }
        this.ctx.fillRect(px, py, bw, bh);
      }
    }

    // Active player trade routes as dashed gold sea-lane lines
    if (this.buildings) {
      this.ctx.save();
      this.ctx.strokeStyle = 'rgba(244, 211, 94, 0.72)';
      this.ctx.lineWidth = 1.4;
      this.ctx.setLineDash([3, 3]);
      for (let i = 0; i < this.ships.length; i++) {
        const s = this.ships[i];
        if (!s || s.ownerId !== this.localPlayerId || !s.tradeRoute?.enabled || s.tradeRoute.stops.length < 2) {
          continue;
        }
        const stops = s.tradeRoute.stops;
        this.ctx.beginPath();
        let moved = false;
        for (let k = 0; k <= stops.length; k++) {
          const st = stops[k % stops.length]!;
          const b = this.buildings.get(st.warehouseId);
          if (!b) continue;
          const rx = (b.x + b.sizeX * 0.5 - this.map.bounds.minX) * scaleX;
          const ry = (b.y + b.sizeY * 0.5 - this.map.bounds.minY) * scaleY;
          if (!moved) {
            this.ctx.moveTo(rx, ry);
            moved = true;
          } else {
            this.ctx.lineTo(rx, ry);
          }
        }
        if (moved) this.ctx.stroke();
      }
      this.ctx.restore();
    }

    for (let i = 0; i < this.activeFires.length; i++) {
      const f = this.activeFires[i];
      if (!f) continue;
      const px = Math.floor((f.x - this.map.bounds.minX) * scaleX);
      const py = Math.floor((f.y - this.map.bounds.minY) * scaleY);
      this.ctx.fillStyle = '#ff5500';
      this.ctx.fillRect(px - 1, py - 1, 5, 5);
    }

    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      if (!s || s.onExpedition) continue;
      const px = Math.floor((s.x - this.map.bounds.minX) * scaleX);
      const py = Math.floor((s.y - this.map.bounds.minY) * scaleY);
      this.ctx.fillStyle =
        s.ownerId === FACTIONS.PIRATES
          ? '#ef4444'
          : s.ownerId === FACTIONS.FREE_TRADER
            ? '#fbbf24'
            : s.ownerId === FACTIONS.AI_OPPONENT
              ? '#c084fc'
              : s.ownerId === FACTIONS.AI_OPPONENT_2
                ? '#fb923c'
                : s.ownerId === this.localPlayerId
                  ? '#ffffff'
                  : (FACTION_COLORS[s.ownerId]?.hex ?? '#e63946');
      this.ctx.fillRect(px - 2, py - 2, 4, 4);
    }

    // Fog of War shroud hides unexplored islands, rival buildings, and ships
    if (this.fogGrid && this.fogGrid.enabled) {
      const g = this.fogGrid;
      const cellPxW = Math.ceil(FOG_CELL_SIZE * scaleX) + 1;
      const cellPxH = Math.ceil(FOG_CELL_SIZE * scaleY) + 1;
      this.ctx.fillStyle = '#071320';
      for (let cy = 0; cy < g.rows; cy++) {
        const rowOff = cy * g.cols;
        const py = Math.floor((g.minY + cy * FOG_CELL_SIZE - this.map.bounds.minY) * scaleY);
        for (let cx = 0; cx < g.cols; cx++) {
          if (g.cells[rowOff + cx] === 1) continue;
          const px = Math.floor((g.minX + cx * FOG_CELL_SIZE - this.map.bounds.minX) * scaleX);
          this.ctx.fillRect(px, py, cellPxW, cellPxH);
        }
      }
    }

    // Active multiplayer map pings (visible even over Fog of War for allied/lobby coordination)
    if (this.mapPings.length > 0) {
      const now = Date.now();
      for (let i = this.mapPings.length - 1; i >= 0; i--) {
        const p = this.mapPings[i]!;
        if (now > p.expiresAt) {
          this.mapPings.splice(i, 1);
          continue;
        }
        const px = Math.floor((p.x - this.map.bounds.minX) * scaleX);
        const py = Math.floor((p.y - this.map.bounds.minY) * scaleY);
        this.ctx.strokeStyle = p.color;
        this.ctx.lineWidth = 2;
        this.ctx.beginPath();
        this.ctx.arc(px, py, 7, 0, Math.PI * 2);
        this.ctx.stroke();
      }
    }

    // Camera reticle
    const cx = Math.floor((this.camCenterX - this.map.bounds.minX) * scaleX);
    const cy = Math.floor((this.camCenterY - this.map.bounds.minY) * scaleY);
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    this.ctx.lineWidth = 1.5;
    this.ctx.strokeRect(cx - 12, cy - 9, 24, 18);
  }
}
