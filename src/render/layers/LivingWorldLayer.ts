import { Container, Sprite, Text, Texture } from 'pixi.js';
import { ASSET_SCALE, BUILDINGS, type CameraRotation } from '../../shared/constants';
import type { FogOfWarGrid } from '../../shared/fogOfWar';
import type { ActionSetMap, BuildingInstanceData, ShipSummary } from '../../shared/types';
import type { AssetLoader } from '../AssetLoader';
import { getViewSpriteRotation, gridToScreen, type IsoPoint } from '../iso/IsoMath';
import type { GraphicsQuality } from './WaterLayer';

interface FloatingTextRecord {
  readonly label: Text;
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  vy: number;
}

interface WakeParticle {
  readonly sprite: Sprite;
  active: boolean;
  age: number;
  life: number;
  worldX: number;
  worldY: number;
  driftX: number;
  driftY: number;
  baseScale: number;
  angleRad: number;
}

interface DamageSmokeParticle {
  readonly sprite: Sprite;
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseScale: number;
  isEmber: boolean;
}

interface FireworkParticle {
  readonly sprite: Sprite;
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  baseScale: number;
}

interface CitizenStroller {
  readonly sprite: Sprite;
  readonly primarySetId: string;
  readonly fallbackSetId: string;
  readonly animOffsetMs: number;
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  facingDeg: number;
  t: number;
  speed: number;
  laneOffsetX: number;
  laneOffsetY: number;
}

interface ShipTrackState {
  x: number;
  y: number;
  wakeAccum: number;
  smokeAccum: number;
  sideToggle: number;
}

const MAX_WAKE_PARTICLES = 96;
const MAX_DAMAGE_SMOKE = 44;
const MAX_FIREWORK_PARTICLES = 96;
const MAX_CITIZENS = 28;

/** Authentic Unknown Horizons 8-direction animated townspeople (loaded lazily from units-inhabitants). */
const INHABITANT_ACTIONSETS = [
  'as_pioneermale0',
  'as_pioneerfemale0',
  'as_settlermale0',
  'as_settlerfemale0',
  'as_citizenmale0',
  'as_citizenfemale0',
] as const;

/** Core worker sprites already present in units-workers.json used seamlessly while units-inhabitants loads. */
const FALLBACK_WORKER_ACTIONSETS = ['as_carrier0', 'as_lumberjackunit0', 'as_hunterunit0'] as const;

const FIREWORK_COLORS = [0xfde047, 0x38bdf8, 0xfb7185, 0x4ade80, 0xf59e0b, 0xc084fc] as const;

function gridDeltaToFacingDeg(dx: number, dy: number, fallback = 225): number {
  if (dx === 0 && dy === 0) return fallback;
  const sx = dx - dy;
  const sy = dx + dy;
  const deg = (Math.atan2(-sy, sx) * 180) / Math.PI;
  return ((Math.round(deg / 45) * 45) % 360 + 360) % 360;
}

const TOWN_LIFE_BUILDINGS = new Set<number>([
  BUILDINGS.RESIDENTIAL,
  BUILDINGS.MAIN_SQUARE,
  BUILDINGS.TAVERN,
  BUILDINGS.PAVILION,
  BUILDINGS.PUBLIC_BATH,
  BUILDINGS.VILLAGE_SCHOOL,
  BUILDINGS.MONUMENT,
]);

function createWakeTexture(): Texture {
  const w = 48;
  const h = 24;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 2, w * 0.5, h * 0.5, w * 0.48);
    grad.addColorStop(0, 'rgba(241, 249, 255, 0.85)');
    grad.addColorStop(0.55, 'rgba(210, 236, 252, 0.42)');
    grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.5, w * 0.46, h * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(canvas);
}

function createSoftCircleTexture(innerRgba: string, outerRgba: string, size = 32): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const r = size * 0.5;
    const grad = ctx.createRadialGradient(r, r, 1, r, r, r);
    grad.addColorStop(0, innerRgba);
    grad.addColorStop(0.55, innerRgba.replace('0.95', '0.48'));
    grad.addColorStop(1, outerRgba);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return Texture.from(canvas);
}

/**
 * Purely visual "Living World" layer (Paket 3):
 * - Ship bow/stern foam wakes aligned with motion & wind
 * - Rising smoke & embers on damaged ships (< 55% HP)
 * - Authentic 8-direction animated Unknown Horizons citizens strolling along town road networks
 * - Celebratory fireworks on tier-up and Cathedral completion
 *
 * Uses pre-allocated sprite pools (zero per-frame allocations after init).
 */
export class LivingWorldLayer {
  private readonly wakeContainer = new Container({ label: 'living-wakes' });
  private readonly citizenContainer = new Container({ label: 'living-citizens', sortableChildren: true });
  private readonly fxContainer = new Container({ label: 'living-fx' });

  private readonly assets: AssetLoader | null;
  private readonly actionSetIndex: ActionSetMap | null;
  private inhabitantsAtlasRequested = false;

  private readonly wakeTexture: Texture;
  private readonly smokeTexture: Texture;
  private readonly sparkTexture: Texture;

  private readonly wakes: WakeParticle[] = [];
  private readonly damageSmokes: DamageSmokeParticle[] = [];
  private readonly fireworks: FireworkParticle[] = [];
  private readonly citizens: CitizenStroller[] = [];
  private readonly floatingTexts: FloatingTextRecord[] = [];

  private readonly shipTracks = new Map<number, ShipTrackState>();
  private readonly roadTiles: Array<[number, number]> = [];
  private readonly roadAdjacency = new Map<string, Array<[number, number]>>();
  private readonly tempPt: IsoPoint = { x: 0, y: 0 };
  private readonly tempPt2: IsoPoint = { x: 0, y: 0 };

  private wakeCursor = 0;
  private smokeCursor = 0;
  private fireworkCursor = 0;
  private floatingTextCursor = 0;
  private rngState = 133791;
  private lastMs = 0;
  private camRot: CameraRotation = 45;
  private quality: GraphicsQuality = 'high';
  private fogGrid: FogOfWarGrid | null = null;
  private windAngleDeg = 45;
  private windStrength = 0.65;

  constructor(
    decalContainer: Container,
    entityOverlayContainer: Container,
    particleContainer: Container,
    assets: AssetLoader | null = null,
    actionSetIndex: ActionSetMap | null = null,
  ) {
    this.assets = assets;
    this.actionSetIndex = actionSetIndex;
    decalContainer.addChild(this.wakeContainer);
    entityOverlayContainer.addChild(this.citizenContainer);
    particleContainer.addChild(this.fxContainer);

    this.wakeTexture = createWakeTexture();
    this.smokeTexture = createSoftCircleTexture('rgba(55, 65, 81, 0.95)', 'rgba(55, 65, 81, 0)', 40);
    this.sparkTexture = createSoftCircleTexture('rgba(255, 250, 220, 0.95)', 'rgba(255, 200, 80, 0)', 24);

    for (let i = 0; i < MAX_WAKE_PARTICLES; i++) {
      const sprite = new Sprite(this.wakeTexture);
      sprite.anchor.set(0.5);
      sprite.visible = false;
      this.wakeContainer.addChild(sprite);
      this.wakes.push({
        sprite,
        active: false,
        age: 0,
        life: 1.2,
        worldX: 0,
        worldY: 0,
        driftX: 0,
        driftY: 0,
        baseScale: 0.45 * ASSET_SCALE,
        angleRad: 0,
      });
    }

    for (let i = 0; i < MAX_DAMAGE_SMOKE; i++) {
      const sprite = new Sprite(this.smokeTexture);
      sprite.anchor.set(0.5);
      sprite.visible = false;
      this.fxContainer.addChild(sprite);
      this.damageSmokes.push({
        sprite,
        active: false,
        age: 0,
        life: 1.4,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        baseScale: 0.35 * ASSET_SCALE,
        isEmber: false,
      });
    }

    for (let i = 0; i < MAX_FIREWORK_PARTICLES; i++) {
      const sprite = new Sprite(this.sparkTexture);
      sprite.anchor.set(0.5);
      sprite.blendMode = 'add';
      sprite.visible = false;
      this.fxContainer.addChild(sprite);
      this.fireworks.push({
        sprite,
        active: false,
        age: 0,
        life: 1.3,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        gravity: 95 * ASSET_SCALE,
        baseScale: 0.55 * ASSET_SCALE,
      });
    }

    for (let i = 0; i < 18; i++) {
      const label = new Text({
        text: '',
        style: {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: 13 * ASSET_SCALE,
          fontWeight: '700',
          fill: '#f4d35e',
          stroke: { color: '#0b1628', width: 3 * ASSET_SCALE },
        },
      });
      label.anchor.set(0.5, 0.5);
      label.visible = false;
      this.fxContainer.addChild(label);
      this.floatingTexts.push({
        label,
        active: false,
        age: 0,
        life: 1.4,
        x: 0,
        y: 0,
        vy: -24 * ASSET_SCALE,
      });
    }

    for (let i = 0; i < MAX_CITIZENS; i++) {
      const sprite = new Sprite();
      sprite.roundPixels = false;
      sprite.visible = false;
      this.citizenContainer.addChild(sprite);
      this.citizens.push({
        sprite,
        primarySetId: INHABITANT_ACTIONSETS[i % INHABITANT_ACTIONSETS.length]!,
        fallbackSetId: FALLBACK_WORKER_ACTIONSETS[i % FALLBACK_WORKER_ACTIONSETS.length]!,
        animOffsetMs: (i * 197) % 1000,
        active: false,
        fromX: 0,
        fromY: 0,
        toX: 0,
        toY: 0,
        facingDeg: 225,
        t: 0,
        speed: 0.42,
        laneOffsetX: ((i % 3) - 1) * 4 * ASSET_SCALE,
        laneOffsetY: (((i >> 1) % 3) - 1) * 2.5 * ASSET_SCALE,
      });
    }
  }

  private nextRand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 4294967296;
  }

  setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const enabled = quality !== 'low';
    this.wakeContainer.visible = enabled;
    this.citizenContainer.visible = enabled;
  }

  setFogGrid(fog: FogOfWarGrid | null): void {
    this.fogGrid = fog;
  }

  setRotation(rot: CameraRotation): void {
    this.camRot = rot;
  }

  setWind(angleDeg: number, strength: number): void {
    this.windAngleDeg = angleDeg;
    this.windStrength = strength;
  }

  clear(): void {
    this.shipTracks.clear();
    this.roadTiles.length = 0;
    this.roadAdjacency.clear();
    for (const w of this.wakes) {
      w.active = false;
      w.sprite.visible = false;
    }
    for (const s of this.damageSmokes) {
      s.active = false;
      s.sprite.visible = false;
    }
    for (const f of this.fireworks) {
      f.active = false;
      f.sprite.visible = false;
    }
    for (const c of this.citizens) {
      c.active = false;
      c.sprite.visible = false;
    }
    for (const ft of this.floatingTexts) {
      ft.active = false;
      ft.label.visible = false;
    }
  }

  /** Rebuilds the lightweight town-road walking graph whenever buildings change. */
  syncTownRoads(buildings: ReadonlyMap<number, BuildingInstanceData> | null): void {
    this.roadTiles.length = 0;
    this.roadAdjacency.clear();
    if (!buildings) {
      for (const c of this.citizens) {
        c.active = false;
        c.sprite.visible = false;
      }
      return;
    }

    const roadSet = new Set<string>();
    const townCenters: Array<[number, number]> = [];
    for (const b of buildings.values()) {
      if (b.buildingId === BUILDINGS.TRAIL || b.buildingId === BUILDINGS.GRAVEL_PATH) {
        roadSet.add(`${b.x},${b.y}`);
      } else if (!b.underConstruction && TOWN_LIFE_BUILDINGS.has(b.buildingId)) {
        townCenters.push([b.x + b.sizeX * 0.5, b.y + b.sizeY * 0.5]);
      }
    }

    if (roadSet.size < 2 || townCenters.length === 0) {
      for (const c of this.citizens) {
        c.active = false;
        c.sprite.visible = false;
      }
      return;
    }

    // Keep roads near town centers so citizens stroll through lively residential/plaza streets
    const livelyRoads = new Set<string>();
    for (const key of roadSet) {
      const [rxStr, ryStr] = key.split(',');
      const rx = Number(rxStr);
      const ry = Number(ryStr);
      let nearTown = false;
      for (let i = 0; i < townCenters.length; i++) {
        const tc = townCenters[i]!;
        if (Math.abs(rx - tc[0]) + Math.abs(ry - tc[1]) <= 9) {
          nearTown = true;
          break;
        }
      }
      if (nearTown) {
        livelyRoads.add(key);
        this.roadTiles.push([rx, ry]);
      }
    }

    const dirs: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [rx, ry] of this.roadTiles) {
      const neighbors: Array<[number, number]> = [];
      for (const [dx, dy] of dirs) {
        const nk = `${rx + dx},${ry + dy}`;
        if (livelyRoads.has(nk)) neighbors.push([rx + dx, ry + dy]);
      }
      if (neighbors.length > 0) {
        this.roadAdjacency.set(`${rx},${ry}`, neighbors);
      }
    }

    const targetCount = Math.min(
      this.quality === 'high' ? MAX_CITIZENS : Math.floor(MAX_CITIZENS * 0.5),
      Math.max(0, Math.min(townCenters.length * 2, Math.floor(this.roadTiles.length * 0.4))),
    );

    if (targetCount > 0 && this.assets && !this.inhabitantsAtlasRequested) {
      this.inhabitantsAtlasRequested = true;
      void this.assets.ensureCategories(['units-inhabitants']);
    }

    for (let i = 0; i < this.citizens.length; i++) {
      const c = this.citizens[i]!;
      if (i >= targetCount || this.roadTiles.length === 0) {
        c.active = false;
        c.sprite.visible = false;
        continue;
      }
      if (!c.active) {
        const start = this.roadTiles[Math.floor(this.nextRand() * this.roadTiles.length)]!;
        const nbrs = this.roadAdjacency.get(`${start[0]},${start[1]}`);
        if (!nbrs || nbrs.length === 0) {
          c.active = false;
          c.sprite.visible = false;
          continue;
        }
        const next = nbrs[Math.floor(this.nextRand() * nbrs.length)]!;
        c.fromX = start[0];
        c.fromY = start[1];
        c.toX = next[0];
        c.toY = next[1];
        c.facingDeg = gridDeltaToFacingDeg(c.toX - c.fromX, c.toY - c.fromY, 225);
        c.t = this.nextRand();
        c.speed = 0.36 + this.nextRand() * 0.18;
        c.active = true;
      }
    }
  }

  /** Launches celebratory starburst fireworks above a grid tile (tier-up / Cathedral completion). */
  triggerFireworks(gridX: number, gridY: number, bursts = 3): void {
    gridToScreen(gridX, gridY, this.camRot, this.tempPt);
    const cx = this.tempPt.x;
    const cy = this.tempPt.y - 42 * ASSET_SCALE;

    for (let b = 0; b < bursts; b++) {
      const bx = cx + (this.nextRand() - 0.5) * 90 * ASSET_SCALE;
      const by = cy - b * 24 * ASSET_SCALE - this.nextRand() * 36 * ASSET_SCALE;
      const color = FIREWORK_COLORS[Math.floor(this.nextRand() * FIREWORK_COLORS.length)]!;
      const rays = 16;
      for (let r = 0; r < rays; r++) {
        const p = this.fireworks[this.fireworkCursor % MAX_FIREWORK_PARTICLES]!;
        this.fireworkCursor++;
        const angle = (r / rays) * Math.PI * 2 + this.nextRand() * 0.18;
        const speed = (55 + this.nextRand() * 58) * ASSET_SCALE;
        p.active = true;
        p.age = -b * 0.22;
        p.life = 1.05 + this.nextRand() * 0.45;
        p.x = bx;
        p.y = by;
        p.vx = Math.cos(angle) * speed;
        p.vy = Math.sin(angle) * speed - 22 * ASSET_SCALE;
        p.gravity = 92 * ASSET_SCALE;
        p.baseScale = (0.45 + this.nextRand() * 0.3) * ASSET_SCALE;
        p.sprite.tint = color;
        p.sprite.visible = false;
      }
    }
  }

  /** Spawns a crisp rising & fading world-space feedback label (e.g. "+250 G", "-36 TP", "★ Aufstieg!"). */
  spawnFloatingText(gridX: number, gridY: number, text: string, colorHex = '#f4d35e'): void {
    if (this.floatingTexts.length === 0) return;
    if (this.fogGrid && this.fogGrid.enabled && !this.fogGrid.isExplored(Math.round(gridX), Math.round(gridY))) {
      return;
    }
    gridToScreen(gridX, gridY, this.camRot, this.tempPt);
    const rec = this.floatingTexts[this.floatingTextCursor % this.floatingTexts.length]!;
    this.floatingTextCursor++;
    rec.active = true;
    rec.age = 0;
    rec.life = 1.45;
    rec.x = this.tempPt.x + (this.nextRand() - 0.5) * 16 * ASSET_SCALE;
    rec.y = this.tempPt.y - 34 * ASSET_SCALE;
    rec.vy = -26 * ASSET_SCALE;
    rec.label.text = text;
    rec.label.style.fill = colorHex;
    rec.label.position.set(rec.x, rec.y);
    rec.label.alpha = 1;
    rec.label.visible = true;
  }

  /** Spawns a white cannon muzzle smoke & orange flash burst at a firing origin. */
  spawnMuzzleSmoke(gridX: number, gridY: number): void {
    if (this.quality === 'low') return;
    gridToScreen(gridX, gridY, this.camRot, this.tempPt);
    for (let i = 0; i < 3; i++) {
      const p = this.damageSmokes[this.smokeCursor % MAX_DAMAGE_SMOKE]!;
      this.smokeCursor++;
      p.active = true;
      p.age = 0;
      p.life = 0.55 + this.nextRand() * 0.25;
      p.x = this.tempPt.x + (this.nextRand() - 0.5) * 12 * ASSET_SCALE;
      p.y = this.tempPt.y - 18 * ASSET_SCALE;
      p.vx = (this.nextRand() - 0.5) * 28 * ASSET_SCALE;
      p.vy = -(12 + this.nextRand() * 14) * ASSET_SCALE;
      p.baseScale = (i === 0 ? 0.34 : 0.48) * ASSET_SCALE;
      p.isEmber = i === 0;
      p.sprite.texture = i === 0 ? this.sparkTexture : this.smokeTexture;
      p.sprite.tint = i === 0 ? 0xfbbf24 : 0xe2e8f0;
      p.sprite.visible = true;
    }
  }

  /** Spawns a foam water splash / splinter burst when a cannonball lands. */
  spawnImpactSplash(gridX: number, gridY: number): void {
    if (this.quality === 'low') return;
    gridToScreen(gridX, gridY, this.camRot, this.tempPt);
    for (let i = 0; i < 5; i++) {
      const f = this.fireworks[this.fireworkCursor % MAX_FIREWORK_PARTICLES]!;
      this.fireworkCursor++;
      const ang = -Math.PI * 0.25 - this.nextRand() * Math.PI * 0.5;
      const spd = (32 + this.nextRand() * 44) * ASSET_SCALE;
      f.active = true;
      f.age = 0;
      f.life = 0.5 + this.nextRand() * 0.25;
      f.x = this.tempPt.x;
      f.y = this.tempPt.y - 6 * ASSET_SCALE;
      f.vx = Math.cos(ang) * spd;
      f.vy = Math.sin(ang) * spd;
      f.gravity = 135 * ASSET_SCALE;
      f.baseScale = (0.34 + this.nextRand() * 0.2) * ASSET_SCALE;
      f.sprite.tint = i % 2 === 0 ? 0xe0f2fe : 0xfbbf24;
      f.sprite.visible = true;
    }
  }

  private spawnWake(worldX: number, worldY: number, headingRad: number): void {
    const p = this.wakes[this.wakeCursor % MAX_WAKE_PARTICLES]!;
    this.wakeCursor++;
    const windRad = (this.windAngleDeg * Math.PI) / 180;
    p.active = true;
    p.age = 0;
    p.life = 1.15 + this.nextRand() * 0.35;
    p.worldX = worldX;
    p.worldY = worldY;
    p.driftX = Math.cos(windRad) * 0.14 * this.windStrength;
    p.driftY = Math.sin(windRad) * 0.14 * this.windStrength;
    p.baseScale = (0.36 + this.nextRand() * 0.14) * ASSET_SCALE;
    p.angleRad = headingRad;
    p.sprite.visible = true;
  }

  private spawnShipDamagePuff(screenX: number, screenY: number, isEmber: boolean): void {
    const p = this.damageSmokes[this.smokeCursor % MAX_DAMAGE_SMOKE]!;
    this.smokeCursor++;
    p.active = true;
    p.age = 0;
    p.life = isEmber ? 0.65 + this.nextRand() * 0.3 : 1.15 + this.nextRand() * 0.4;
    p.x = screenX + (this.nextRand() - 0.5) * 14 * ASSET_SCALE;
    p.y = screenY - (14 + this.nextRand() * 10) * ASSET_SCALE;
    p.vx = (8 + this.nextRand() * 12) * ASSET_SCALE;
    p.vy = -(22 + this.nextRand() * 18) * ASSET_SCALE;
    p.baseScale = (isEmber ? 0.22 : 0.42) * ASSET_SCALE;
    p.isEmber = isEmber;
    p.sprite.texture = isEmber ? this.sparkTexture : this.smokeTexture;
    p.sprite.tint = isEmber ? 0xff7b29 : 0x334155;
    p.sprite.visible = true;
  }

  /** Zero-allocation per-frame update of wakes, damaged ship smoke, strolling citizens, and fireworks. */
  update(elapsedMs: number, ships: readonly ShipSummary[], camRot: CameraRotation): void {
    this.camRot = camRot;
    const dtSec = this.lastMs > 0 ? Math.min(0.08, Math.max(0, (elapsedMs - this.lastMs) * 0.001)) : 0.016;
    this.lastMs = elapsedMs;

    // 1. Track ship wakes & damaged ship smoke
    if (this.quality !== 'low') {
      const seenIds = new Set<number>();
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i]!;
        if (s.onExpedition) continue;
        if (this.fogGrid && this.fogGrid.enabled && !this.fogGrid.isExplored(Math.round(s.x), Math.round(s.y))) {
          continue;
        }
        seenIds.add(s.id);
        let track = this.shipTracks.get(s.id);
        if (!track) {
          track = { x: s.x, y: s.y, wakeAccum: 0, smokeAccum: 0, sideToggle: 1 };
          this.shipTracks.set(s.id, track);
        }
        const dx = s.x - track.x;
        const dy = s.y - track.y;
        const dist = Math.hypot(dx, dy);
        track.x = s.x;
        track.y = s.y;

        if (dist > 0.004 || s.state === 'SAILING') {
          track.wakeAccum += dtSec;
          if (track.wakeAccum >= 0.14) {
            track.wakeAccum = 0;
            const heading = dist > 0.001 ? Math.atan2(dy, dx) : 0;
            track.sideToggle = -track.sideToggle;
            const perpX = -Math.sin(heading) * 0.18 * track.sideToggle;
            const perpY = Math.cos(heading) * 0.18 * track.sideToggle;
            this.spawnWake(
              s.x - Math.cos(heading) * 0.35 + perpX,
              s.y - Math.sin(heading) * 0.35 + perpY,
              heading,
            );
          }
        }

        const hpRatio = s.maxHp > 0 ? s.hp / s.maxHp : 1;
        if (hpRatio < 0.55) {
          track.smokeAccum += dtSec;
          const interval = hpRatio < 0.28 ? 0.14 : 0.26;
          if (track.smokeAccum >= interval) {
            track.smokeAccum = 0;
            gridToScreen(s.x, s.y, camRot, this.tempPt);
            this.spawnShipDamagePuff(this.tempPt.x, this.tempPt.y, false);
            if (hpRatio < 0.35) {
              this.spawnShipDamagePuff(this.tempPt.x, this.tempPt.y, true);
            }
          }
        }
      }
      for (const id of this.shipTracks.keys()) {
        if (!seenIds.has(id)) this.shipTracks.delete(id);
      }

      // Advance wakes
      for (let i = 0; i < this.wakes.length; i++) {
        const w = this.wakes[i]!;
        if (!w.active) continue;
        w.age += dtSec;
        if (w.age >= w.life) {
          w.active = false;
          w.sprite.visible = false;
          continue;
        }
        w.worldX += w.driftX * dtSec;
        w.worldY += w.driftY * dtSec;
        const p = w.age / w.life;
        gridToScreen(w.worldX, w.worldY, camRot, this.tempPt);
        w.sprite.position.set(this.tempPt.x, this.tempPt.y + 4 * ASSET_SCALE);
        w.sprite.scale.set(w.baseScale * (0.65 + p * 1.15), w.baseScale * (0.45 + p * 0.85));
        w.sprite.alpha = (1 - p) * (1 - p) * 0.58;
      }

      // Advance damaged ship smoke & embers
      for (let i = 0; i < this.damageSmokes.length; i++) {
        const p = this.damageSmokes[i]!;
        if (!p.active) continue;
        p.age += dtSec;
        if (p.age >= p.life) {
          p.active = false;
          p.sprite.visible = false;
          continue;
        }
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        const t = p.age / p.life;
        p.sprite.position.set(p.x, p.y);
        p.sprite.scale.set(p.baseScale * (p.isEmber ? 1 - t * 0.5 : 0.6 + t * 1.25));
        p.sprite.alpha = Math.sin(t * Math.PI) * (p.isEmber ? 0.92 : 0.58);
      }

      // Advance strolling city citizens with real 8-direction Unknown Horizons villager animations
      const hasAtlas = Boolean(this.assets && this.actionSetIndex);
      for (let i = 0; i < this.citizens.length; i++) {
        const c = this.citizens[i]!;
        if (!c.active) continue;
        c.t += c.speed * dtSec;
        if (c.t >= 1) {
          c.t -= 1;
          const prevX = c.fromX;
          const prevY = c.fromY;
          c.fromX = c.toX;
          c.fromY = c.toY;
          const nbrs = this.roadAdjacency.get(`${c.fromX},${c.fromY}`);
          if (!nbrs || nbrs.length === 0) {
            c.active = false;
            c.sprite.visible = false;
            continue;
          }
          // Prefer not immediately reversing direction when a road continues
          let next = nbrs[0]!;
          if (nbrs.length > 1) {
            const forward = nbrs.filter((n) => n[0] !== prevX || n[1] !== prevY);
            const pool = forward.length > 0 ? forward : nbrs;
            next = pool[Math.floor(this.nextRand() * pool.length)]!;
          }
          c.toX = next[0];
          c.toY = next[1];
          c.facingDeg = gridDeltaToFacingDeg(c.toX - c.fromX, c.toY - c.fromY, c.facingDeg);
        }

        const gx = c.fromX + (c.toX - c.fromX) * c.t;
        const gy = c.fromY + (c.toY - c.fromY) * c.t;
        if (
          !hasAtlas ||
          (this.fogGrid && this.fogGrid.enabled && !this.fogGrid.isExplored(Math.round(gx), Math.round(gy)))
        ) {
          c.sprite.visible = false;
          continue;
        }

        const viewRot = getViewSpriteRotation(c.facingDeg, camRot);
        const frameIdx = Math.floor((elapsedMs + c.animOffsetMs) / 55);
        const tex =
          this.assets!.resolveActionTexture(this.actionSetIndex!, c.primarySetId, ['move', 'idle'], viewRot, frameIdx) ??
          this.assets!.resolveActionTexture(this.actionSetIndex!, c.fallbackSetId, ['move', 'idle'], viewRot, frameIdx);
        if (!tex) {
          c.sprite.visible = false;
          continue;
        }

        gridToScreen(gx, gy, camRot, this.tempPt2);
        c.sprite.texture = tex;
        c.sprite.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        c.sprite.position.set(this.tempPt2.x + c.laneOffsetX, this.tempPt2.y + c.laneOffsetY);
        c.sprite.zIndex = Math.round(this.tempPt2.y);
        c.sprite.visible = true;
      }
    }

    // 2. Always advance celebration fireworks even on low quality
    for (let i = 0; i < this.fireworks.length; i++) {
      const f = this.fireworks[i]!;
      if (!f.active) continue;
      f.age += dtSec;
      if (f.age < 0) continue;
      if (f.age >= f.life) {
        f.active = false;
        f.sprite.visible = false;
        continue;
      }
      f.sprite.visible = true;
      f.vy += f.gravity * dtSec;
      f.vx *= Math.max(0.92, 1 - dtSec * 1.2);
      f.x += f.vx * dtSec;
      f.y += f.vy * dtSec;
      const t = f.age / f.life;
      f.sprite.position.set(f.x, f.y);
      f.sprite.scale.set(f.baseScale * (1 - t * 0.55));
      f.sprite.alpha = Math.max(0, 1 - t * t);
    }

    // 3. Advance rising & fading floating feedback texts
    for (let i = 0; i < this.floatingTexts.length; i++) {
      const ft = this.floatingTexts[i]!;
      if (!ft.active) continue;
      ft.age += dtSec;
      if (ft.age >= ft.life) {
        ft.active = false;
        ft.label.visible = false;
        continue;
      }
      ft.y += ft.vy * dtSec;
      const t = ft.age / ft.life;
      ft.label.position.set(ft.x, ft.y);
      ft.label.alpha = t < 0.7 ? 1 : Math.max(0, (1 - t) / 0.3);
    }
  }

  destroy(): void {
    this.wakeTexture.destroy(true);
    this.smokeTexture.destroy(true);
    this.sparkTexture.destroy(true);
    this.wakeContainer.destroy({ children: true });
    this.citizenContainer.destroy({ children: true });
    this.fxContainer.destroy({ children: true });
  }
}
