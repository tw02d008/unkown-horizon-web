import { BlurFilter, ColorMatrixFilter, Container, Sprite, Texture } from 'pixi.js';
import { ASSET_SCALE, BUILDINGS, type CameraRotation } from '../../shared/constants';
import type { ActiveFireInfo, BuildingInstanceData, MapData } from '../../shared/types';
import { footprintScreenCenter, gridToScreen, type IsoPoint } from '../iso/IsoMath';
import type { GraphicsQuality } from './WaterLayer';

interface CloudRecord {
  readonly sprite: Sprite;
  worldX: number;
  worldY: number;
  speedX: number;
  speedY: number;
}

interface GlowRecord {
  readonly sprite: Sprite;
  baseAlpha: number;
  baseScale: number;
  phase: number;
  isFire: boolean;
}

interface SmokePuffRecord {
  readonly sprite: Sprite;
  baseX: number;
  baseY: number;
  phaseOffset: number;
  speed: number;
  risePx: number;
  driftX: number;
  baseScale: number;
  baseAlpha: number;
}

const GLOW_BUILDING_IDS = new Set<number>([
  BUILDINGS.SMELTERY,
  BUILDINGS.TOOLMAKER,
  BUILDINGS.BRICKYARD,
  BUILDINGS.CHARCOAL_BURNER,
  BUILDINGS.WEAPONSMITH,
  BUILDINGS.CANNON_FOUNDRY,
  BUILDINGS.BAKERY,
  BUILDINGS.TAVERN,
  BUILDINGS.MAIN_SQUARE,
  BUILDINGS.WAREHOUSE,
  BUILDINGS.SIGNAL_FIRE,
  BUILDINGS.MONUMENT,
  BUILDINGS.RESIDENTIAL,
]);

const HEAVY_SMOKE_IDS = new Set<number>([
  BUILDINGS.SMELTERY,
  BUILDINGS.CHARCOAL_BURNER,
  BUILDINGS.BRICKYARD,
  BUILDINGS.TOOLMAKER,
  BUILDINGS.WEAPONSMITH,
  BUILDINGS.CANNON_FOUNDRY,
  BUILDINGS.SIGNAL_FIRE,
]);

const LIGHT_SMOKE_IDS = new Set<number>([
  BUILDINGS.BAKERY,
  BUILDINGS.DISTILLERY,
  BUILDINGS.BREWERY,
  BUILDINGS.SALINE,
  BUILDINGS.PASTRY_SHOP,
  BUILDINGS.BUTCHERY,
  BUILDINGS.PUBLIC_BATH,
]);

const MAX_SMOKE_PUFFS = 96;

function createSmokePuffTexture(): Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const r = size * 0.5;
    const grad = ctx.createRadialGradient(r, r, 2, r, r, r);
    grad.addColorStop(0, 'rgba(245, 248, 252, 0.82)');
    grad.addColorStop(0.5, 'rgba(218, 226, 236, 0.42)');
    grad.addColorStop(1, 'rgba(200, 210, 224, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return Texture.from(canvas);
}

function createCloudShadowTexture(): Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const puffs: ReadonlyArray<readonly [number, number, number]> = [
      [110, 128, 72],
      [152, 114, 62],
      [148, 148, 58],
      [82, 142, 52],
    ];
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      if (!p) continue;
      const grad = ctx.createRadialGradient(p[0], p[1], p[2] * 0.1, p[0], p[1], p[2]);
      grad.addColorStop(0, 'rgba(8, 22, 42, 0.92)');
      grad.addColorStop(0.55, 'rgba(8, 22, 42, 0.45)');
      grad.addColorStop(1, 'rgba(8, 22, 42, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p[0], p[1], p[2], 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return Texture.from(canvas);
}

function createWarmGlowTexture(): Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const r = size * 0.5;
    const grad = ctx.createRadialGradient(r, r, 2, r, r, r);
    grad.addColorStop(0, 'rgba(255, 240, 190, 0.95)');
    grad.addColorStop(0.32, 'rgba(255, 175, 70, 0.55)');
    grad.addColorStop(0.68, 'rgba(255, 110, 20, 0.18)');
    grad.addColorStop(1, 'rgba(255, 90, 10, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return Texture.from(canvas);
}

export type WeatherMoodMode = 'auto' | 'day' | 'sunset' | 'dusk' | 'rain' | 'storm';
export type EffectiveWeatherMood = 'day' | 'sunset' | 'dusk' | 'rain' | 'storm';

const WEATHER_LABELS_DE: Record<WeatherMoodMode, string> = {
  auto: '🔄 Auto',
  day: '☀ Tag',
  sunset: '🌅 Abendgold',
  dusk: '🌙 Dämmerung',
  rain: '🌧 Regen',
  storm: '⛈ Sturm',
};

const MOOD_MATRICES: Record<EffectiveWeatherMood, number[]> = {
  day: [
    1.045, 0.015, -0.01, 0, 0.012,
    0.008, 1.025, 0.005, 0, 0.008,
    -0.015, 0.01, 0.975, 0, 0.0,
    0, 0, 0, 1, 0,
  ],
  sunset: [
    1.16, 0.06, -0.02, 0, 0.045,
    0.03, 0.95, 0.0, 0, 0.012,
    -0.02, 0.0, 0.78, 0, -0.02,
    0, 0, 0, 1, 0,
  ],
  dusk: [
    0.72, 0.02, 0.06, 0, -0.03,
    0.02, 0.78, 0.08, 0, -0.02,
    0.04, 0.08, 0.98, 0, 0.03,
    0, 0, 0, 1, 0,
  ],
  rain: [
    0.86, 0.03, 0.05, 0, -0.015,
    0.03, 0.90, 0.05, 0, -0.01,
    0.04, 0.06, 0.96, 0, 0.01,
    0, 0, 0, 1, 0,
  ],
  storm: [
    0.76, 0.02, 0.06, 0, -0.03,
    0.02, 0.80, 0.07, 0, -0.025,
    0.04, 0.06, 0.92, 0, 0.015,
    0, 0, 0, 1, 0,
  ],
};

function createRainDropTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 6;
  canvas.height = 36;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 36);
    grad.addColorStop(0, 'rgba(186, 230, 253, 0)');
    grad.addColorStop(0.5, 'rgba(186, 230, 253, 0.58)');
    grad.addColorStop(1, 'rgba(224, 242, 254, 0.12)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(4, 0);
    ctx.lineTo(1, 36);
    ctx.stroke();
  }
  return Texture.from(canvas);
}

interface RainDropRecord {
  readonly sprite: Sprite;
  phaseX: number;
  phaseY: number;
  speed: number;
}

/**
 * Manages drifting cloud shadows, dynamic time-of-day & weather color grading,
 * rain streaks & storm lightning, glowing halos around fires/forges/lanterns, and chimney smoke.
 */
export class AtmosphereLayer {
  private readonly rootContainer: Container;
  private readonly cloudContainer = new Container({ label: 'layer-clouds' });
  private readonly smokeContainer = new Container({ label: 'layer-smoke' });
  private readonly glowContainer = new Container({ label: 'layer-glow' });
  private readonly rainContainer = new Container({ label: 'layer-rain' });
  private readonly cloudTexture: Texture;
  private readonly smokeTexture: Texture;
  private readonly glowTexture: Texture;
  private readonly rainTexture: Texture;
  private readonly clouds: CloudRecord[] = [];
  private readonly smokePool: SmokePuffRecord[] = [];
  private readonly glowPool: GlowRecord[] = [];
  private readonly rainDrops: RainDropRecord[] = [];
  private readonly gradingFilter: ColorMatrixFilter;
  private readonly glowBlurFilter: BlurFilter;
  private readonly tempPt: IsoPoint = { x: 0, y: 0 };

  private activeGlowCount = 0;
  private activeSmokeCount = 0;
  private quality: GraphicsQuality = 'high';
  private weatherMode: WeatherMoodMode = 'auto';
  private effectiveMood: EffectiveWeatherMood = 'day';
  private readonly currentMatrix: number[] = [...MOOD_MATRICES.day];
  private worldMinX = -2048;
  private worldMaxX = 2048;
  private worldMinY = -1024;
  private worldMaxY = 3072;
  private lastTickMs = 0;

  constructor(rootContainer: Container, particleContainer: Container) {
    this.rootContainer = rootContainer;
    particleContainer.addChild(
      this.cloudContainer,
      this.smokeContainer,
      this.glowContainer,
      this.rainContainer,
    );

    this.cloudTexture = createCloudShadowTexture();
    this.smokeTexture = createSmokePuffTexture();
    this.glowTexture = createWarmGlowTexture();
    this.rainTexture = createRainDropTexture();

    this.gradingFilter = new ColorMatrixFilter();
    this.gradingFilter.matrix = [...this.currentMatrix] as typeof this.gradingFilter.matrix;
    this.glowBlurFilter = new BlurFilter({ strength: 3.5, quality: 1 });
    this.rootContainer.filters = [this.gradingFilter];
    this.glowContainer.filters = [this.glowBlurFilter];

    // Pre-allocate 8 drifting cloud shadows across the map
    for (let i = 0; i < 8; i++) {
      const sprite = new Sprite(this.cloudTexture);
      sprite.anchor.set(0.5);
      sprite.alpha = 0.14 + (i % 3) * 0.03;
      const sx = (2.4 + (i % 3) * 0.85) * ASSET_SCALE;
      const sy = (1.35 + (i % 2) * 0.45) * ASSET_SCALE;
      sprite.scale.set(sx, sy);
      this.cloudContainer.addChild(sprite);
      this.clouds.push({
        sprite,
        worldX: (i - 4) * 380 * ASSET_SCALE,
        worldY: ((i * 250) % 900) * ASSET_SCALE,
        speedX: (18 + (i % 3) * 6) * ASSET_SCALE,
        speedY: (7 + (i % 2) * 3) * ASSET_SCALE,
      });
    }

    // Pre-allocate 64 rain streaks (only visible in rain/storm)
    for (let i = 0; i < 64; i++) {
      const sprite = new Sprite(this.rainTexture);
      sprite.anchor.set(0.5);
      sprite.alpha = 0.45;
      sprite.scale.set(1.2 * ASSET_SCALE, (1.4 + (i % 3) * 0.35) * ASSET_SCALE);
      this.rainContainer.addChild(sprite);
      this.rainDrops.push({
        sprite,
        phaseX: ((i * 0.6180339) % 1),
        phaseY: ((i * 0.381966) % 1),
        speed: 0.75 + (i % 4) * 0.18,
      });
    }
    this.rainContainer.visible = false;

    this.applyQuality();
  }

  setWeatherMode(mode: WeatherMoodMode): void {
    this.weatherMode = mode;
    if (mode !== 'auto') {
      this.effectiveMood = mode;
    }
    this.applyQuality();
  }

  getWeatherMode(): WeatherMoodMode {
    return this.weatherMode;
  }

  getEffectiveMood(): EffectiveWeatherMood {
    return this.effectiveMood;
  }

  getWeatherLabelDe(): string {
    if (this.weatherMode === 'auto') {
      return `🔄 ${WEATHER_LABELS_DE[this.effectiveMood]}`;
    }
    return WEATHER_LABELS_DE[this.weatherMode];
  }

  setQuality(quality: GraphicsQuality): void {
    if (this.quality === quality) return;
    this.quality = quality;
    this.applyQuality();
  }

  getQuality(): GraphicsQuality {
    return this.quality;
  }

  private applyQuality(): void {
    // glowTexture is already a pre-blurred soft radial canvas — skipping multi-pass GPU BlurFilter
    // saves 2 full-screen render-target passes every single frame with virtually identical visuals.
    this.glowBlurFilter.enabled = false;
    if (this.quality === 'low') {
      this.cloudContainer.visible = false;
      this.smokeContainer.visible = false;
      this.glowContainer.visible = false;
      this.rainContainer.visible = false;
      this.gradingFilter.enabled = this.weatherMode !== 'day' && this.weatherMode !== 'auto';
    } else {
      this.cloudContainer.visible = true;
      this.smokeContainer.visible = true;
      this.glowContainer.visible = true;
      this.gradingFilter.enabled = this.effectiveMood !== 'day';
    }
  }

  setMapBounds(map: MapData, camRot: CameraRotation): void {
    const pad = 16;
    const minG = map.bounds.minX - pad;
    const maxG = map.bounds.maxX + pad;
    const minGy = map.bounds.minY - pad;
    const maxGy = map.bounds.maxY + pad;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const corners: ReadonlyArray<readonly [number, number]> = [
      [minG, minGy],
      [maxG, minGy],
      [minG, maxGy],
      [maxG, maxGy],
    ];
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      if (!c) continue;
      gridToScreen(c[0], c[1], camRot, this.tempPt);
      if (this.tempPt.x < minX) minX = this.tempPt.x;
      if (this.tempPt.x > maxX) maxX = this.tempPt.x;
      if (this.tempPt.y < minY) minY = this.tempPt.y;
      if (this.tempPt.y > maxY) maxY = this.tempPt.y;
    }

    this.worldMinX = minX;
    this.worldMaxX = maxX;
    this.worldMinY = minY;
    this.worldMaxY = maxY;

    const spanX = Math.max(1024, maxX - minX);
    const spanY = Math.max(1024, maxY - minY);
    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      if (!cl) continue;
      cl.worldX = minX + ((i * 0.37) % 1) * spanX;
      cl.worldY = minY + ((i * 0.61) % 1) * spanY;
      cl.sprite.position.set(cl.worldX, cl.worldY);
    }
  }

  private acquireGlowSlot(idx: number): GlowRecord {
    const existing = this.glowPool[idx];
    if (existing) {
      existing.sprite.visible = true;
      return existing;
    }
    const sprite = new Sprite(this.glowTexture);
    sprite.anchor.set(0.5);
    sprite.blendMode = 'add';
    this.glowContainer.addChild(sprite);
    const rec: GlowRecord = {
      sprite,
      baseAlpha: 0.4,
      baseScale: 1,
      phase: 0,
      isFire: false,
    };
    this.glowPool.push(rec);
    return rec;
  }

  private acquireSmokeSlot(idx: number): SmokePuffRecord {
    const existing = this.smokePool[idx];
    if (existing) {
      existing.sprite.visible = true;
      return existing;
    }
    const sprite = new Sprite(this.smokeTexture);
    sprite.anchor.set(0.5);
    this.smokeContainer.addChild(sprite);
    const rec: SmokePuffRecord = {
      sprite,
      baseX: 0,
      baseY: 0,
      phaseOffset: 0,
      speed: 0.25,
      risePx: 32 * ASSET_SCALE,
      driftX: 12 * ASSET_SCALE,
      baseScale: 0.5 * ASSET_SCALE,
      baseAlpha: 0.32,
    };
    this.smokePool.push(rec);
    return rec;
  }

  /** Synchronizes glow & chimney smoke sources from active buildings & fires without allocations after pool warmup. */
  syncLightSources(
    buildings: ReadonlyMap<number, BuildingInstanceData> | null,
    fires: readonly ActiveFireInfo[],
    camRot: CameraRotation,
  ): void {
    let idx = 0;
    let smokeIdx = 0;

    if (buildings) {
      for (const b of buildings.values()) {
        const active = !b.paused && !b.underConstruction;
        const hasGlow = active && GLOW_BUILDING_IDS.has(b.buildingId);
        const isHeavySmoke = active && HEAVY_SMOKE_IDS.has(b.buildingId);
        const isLightSmoke =
          active &&
          (LIGHT_SMOKE_IDS.has(b.buildingId) || (b.buildingId === BUILDINGS.RESIDENTIAL && b.level >= 1));

        if (!hasGlow && !isHeavySmoke && !isLightSmoke) continue;
        footprintScreenCenter(b.x, b.y, b.sizeX, b.sizeY, camRot, this.tempPt);

        if (hasGlow) {
          const rec = this.acquireGlowSlot(idx++);
          const isForge =
            b.buildingId === BUILDINGS.SMELTERY ||
            b.buildingId === BUILDINGS.TOOLMAKER ||
            b.buildingId === BUILDINGS.BRICKYARD ||
            b.buildingId === BUILDINGS.CANNON_FOUNDRY ||
            b.buildingId === BUILDINGS.SIGNAL_FIRE;
          rec.sprite.position.set(this.tempPt.x, this.tempPt.y - 16 * ASSET_SCALE);
          rec.sprite.tint = isForge ? 0xff9a3c : 0xffd57e;
          rec.baseAlpha = isForge ? 0.42 : 0.26;
          rec.baseScale = (isForge ? 0.95 : 0.72) * ASSET_SCALE;
          rec.phase = b.id * 1.13;
          rec.isFire = isForge;
        }

        if ((isHeavySmoke || isLightSmoke) && smokeIdx + 2 <= MAX_SMOKE_PUFFS) {
          const puffCount = isHeavySmoke ? 2 : 1;
          for (let p = 0; p < puffCount; p++) {
            const s = this.acquireSmokeSlot(smokeIdx++);
            s.baseX = this.tempPt.x + (p === 0 ? 2 : -3) * ASSET_SCALE;
            s.baseY = this.tempPt.y - (isHeavySmoke ? 26 : 22) * ASSET_SCALE;
            s.phaseOffset = ((b.id * 0.37 + p * 0.5) % 1 + 1) % 1;
            s.speed = isHeavySmoke ? 0.24 : 0.18;
            s.risePx = (isHeavySmoke ? 38 : 26) * ASSET_SCALE;
            s.driftX = (isHeavySmoke ? 16 : 11) * ASSET_SCALE;
            s.baseScale = (isHeavySmoke ? 0.36 : 0.24) * ASSET_SCALE;
            s.baseAlpha = isHeavySmoke ? 0.42 : 0.26;
            s.sprite.tint = isHeavySmoke ? 0xcbd5e1 : 0xf1f5f9;
          }
        }
      }
    }

    for (let i = 0; i < fires.length; i++) {
      const f = fires[i];
      if (!f) continue;
      footprintScreenCenter(f.x, f.y, f.sizeX, f.sizeY, camRot, this.tempPt);
      const rec = this.acquireGlowSlot(idx++);
      rec.sprite.position.set(this.tempPt.x, this.tempPt.y - 20 * ASSET_SCALE);
      rec.sprite.tint = 0xff7722;
      rec.baseAlpha = 0.72;
      rec.baseScale = 1.45 * ASSET_SCALE;
      rec.phase = f.buildingId * 1.7;
      rec.isFire = true;

      for (let p = 0; p < 2 && smokeIdx < MAX_SMOKE_PUFFS; p++) {
        const s = this.acquireSmokeSlot(smokeIdx++);
        s.baseX = this.tempPt.x;
        s.baseY = this.tempPt.y - 24 * ASSET_SCALE;
        s.phaseOffset = ((f.buildingId * 0.29 + p * 0.5) % 1 + 1) % 1;
        s.speed = 0.34;
        s.risePx = 46 * ASSET_SCALE;
        s.driftX = 18 * ASSET_SCALE;
        s.baseScale = 0.48 * ASSET_SCALE;
        s.baseAlpha = 0.55;
        s.sprite.tint = 0x475569;
      }
    }

    for (let i = idx; i < this.glowPool.length; i++) {
      const rec = this.glowPool[i];
      if (rec) rec.sprite.visible = false;
    }
    for (let i = smokeIdx; i < this.smokePool.length; i++) {
      const s = this.smokePool[i];
      if (s) s.sprite.visible = false;
    }
    this.activeGlowCount = idx;
    this.activeSmokeCount = smokeIdx;
  }

  /** Zero-allocation per-frame cloud drift, weather/time-of-day grading, rain streaks, smoke, and light flicker. */
  update(elapsedMs: number): void {
    const isStormy = this.effectiveMood === 'rain' || this.effectiveMood === 'storm';
    const minStepMs = isStormy ? 16 : 33;
    if (this.lastTickMs > 0 && elapsedMs - this.lastTickMs < minStepMs) {
      return;
    }
    const dtSec = this.lastTickMs > 0 ? Math.min(0.1, Math.max(0, (elapsedMs - this.lastTickMs) * 0.001)) : 0.016;
    this.lastTickMs = elapsedMs;

    // Auto-cycle: gentle 8-minute cycle across Day -> Sunset -> Dusk -> Day -> Rain -> Day
    if (this.weatherMode === 'auto') {
      const cyclePos = ((elapsedMs * 0.001) % 480) / 480;
      if (cyclePos < 0.44) this.effectiveMood = 'day';
      else if (cyclePos < 0.56) this.effectiveMood = 'sunset';
      else if (cyclePos < 0.70) this.effectiveMood = 'dusk';
      else if (cyclePos < 0.84) this.effectiveMood = 'day';
      else if (cyclePos < 0.94) this.effectiveMood = 'rain';
      else this.effectiveMood = 'storm';
    } else {
      this.effectiveMood = this.weatherMode;
    }

    // Smoothly interpolate color grading matrix toward target mood, and disable the full-screen
    // ColorMatrixFilter completely while at daytime identity to avoid an offscreen RenderTexture pass.
    const targetMat = MOOD_MATRICES[this.effectiveMood];
    const dayMat = MOOD_MATRICES.day;
    const blend = Math.min(1, dtSec * 1.4);
    let flashBoost = 0;
    if (this.effectiveMood === 'storm') {
      const flashWave = Math.sin(elapsedMs * 0.0017) * Math.sin(elapsedMs * 0.0073);
      if (flashWave > 0.965) flashBoost = 0.22;
    }
    const fm = this.gradingFilter.matrix;
    let maxDiffFromDay = flashBoost;
    for (let i = 0; i < 20; i++) {
      const nextVal = (this.currentMatrix[i] ?? 0) + ((targetMat[i] ?? 0) - (this.currentMatrix[i] ?? 0)) * blend;
      this.currentMatrix[i] = nextVal;
      fm[i] = nextVal + (i === 4 || i === 9 || i === 14 ? flashBoost : 0);
      const d = Math.abs(nextVal - (dayMat[i] ?? 0));
      if (d > maxDiffFromDay) maxDiffFromDay = d;
    }
    const wantGrading =
      this.quality === 'low'
        ? this.weatherMode !== 'day' && this.weatherMode !== 'auto'
        : maxDiffFromDay > 0.004;
    if (this.gradingFilter.enabled !== wantGrading) {
      this.gradingFilter.enabled = wantGrading;
    }

    if (this.quality === 'low') {
      return;
    }

    const spanX = Math.max(1024, this.worldMaxX - this.worldMinX);
    const spanY = Math.max(1024, this.worldMaxY - this.worldMinY);
    const windMult = this.effectiveMood === 'storm' ? 2.4 : this.effectiveMood === 'rain' ? 1.6 : 1.0;
    const cloudAlphaMult =
      this.effectiveMood === 'storm' ? 1.8 : this.effectiveMood === 'rain' ? 1.4 : 1.0;
    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      if (!cl) continue;
      cl.worldX += cl.speedX * windMult * dtSec;
      cl.worldY += cl.speedY * windMult * dtSec;
      if (cl.worldX > this.worldMaxX) cl.worldX -= spanX;
      if (cl.worldY > this.worldMaxY) cl.worldY -= spanY;
      cl.sprite.position.set(cl.worldX, cl.worldY);
      cl.sprite.alpha = Math.min(0.42, (0.14 + (i % 3) * 0.03) * cloudAlphaMult);
    }

    const showRain = this.effectiveMood === 'rain' || this.effectiveMood === 'storm';
    this.rainContainer.visible = showRain;
    if (showRain) {
      const elapsedSec = elapsedMs * 0.001;
      const rainSpeed = this.effectiveMood === 'storm' ? 1.55 : 1.0;
      const rainAlpha = this.effectiveMood === 'storm' ? 0.56 : 0.36;
      for (let i = 0; i < this.rainDrops.length; i++) {
        const rd = this.rainDrops[i];
        if (!rd) continue;
        const ty = (rd.phaseY + elapsedSec * rd.speed * rainSpeed) % 1;
        const tx = (rd.phaseX - ty * 0.08 + 1) % 1;
        rd.sprite.position.set(
          this.worldMinX + tx * spanX,
          this.worldMinY + ty * spanY,
        );
        rd.sprite.alpha = rainAlpha;
      }
    }

    const elapsedSec = elapsedMs * 0.001;
    for (let i = 0; i < this.activeSmokeCount; i++) {
      const s = this.smokePool[i];
      if (!s || !s.sprite.visible) continue;
      const t = (elapsedSec * s.speed + s.phaseOffset) % 1;
      const sway = Math.sin(t * Math.PI * 2 + s.phaseOffset * 6.28) * 3.5 * ASSET_SCALE;
      s.sprite.position.set(s.baseX + s.driftX * t * windMult + sway, s.baseY - s.risePx * t);
      s.sprite.scale.set(s.baseScale * (0.45 + t * 1.05));
      s.sprite.alpha = Math.sin(t * Math.PI) * s.baseAlpha;
    }

    const glowBoost =
      this.effectiveMood === 'dusk'
        ? 1.75
        : this.effectiveMood === 'sunset' || this.effectiveMood === 'storm'
          ? 1.35
          : 1.0;
    for (let i = 0; i < this.activeGlowCount; i++) {
      const g = this.glowPool[i];
      if (!g || !g.sprite.visible) continue;
      const speed = g.isFire ? 0.0045 : 0.0022;
      const amp = g.isFire ? 0.13 : 0.06;
      const pulse = 1 + Math.sin(elapsedMs * speed + g.phase) * amp;
      g.sprite.alpha = Math.min(0.95, g.baseAlpha * pulse * glowBoost);
      g.sprite.scale.set(g.baseScale * (0.95 + pulse * 0.05) * (this.effectiveMood === 'dusk' ? 1.15 : 1));
    }
  }

  destroy(): void {
    this.rootContainer.filters = null;
    this.glowContainer.filters = null;
    this.cloudTexture.destroy(true);
    this.smokeTexture.destroy(true);
    this.glowTexture.destroy(true);
    this.rainTexture.destroy(true);
    this.gradingFilter.destroy();
    this.glowBlurFilter.destroy();
  }
}
