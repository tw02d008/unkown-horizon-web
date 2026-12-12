import { BufferImageSource, Container, Filter, GlProgram, Sprite, Texture, UniformGroup } from 'pixi.js';
import type { Viewport } from 'pixi-viewport';
import { GROUND_ID, TILE_HALF_HEIGHT, TILE_HALF_WIDTH, type CameraRotation } from '../../shared/constants';
import type { MapData } from '../../shared/types';
import { gridToScreen, type IsoPoint } from '../iso/IsoMath';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface CoastalDistanceFieldData {
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  readonly originY: number;
  readonly rgba: Uint8Array;
}

const DEFAULT_FILTER_VERT = `in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vScreenPos;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition( void )
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord( void )
{
    return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
    vScreenPos = aPosition * uOutputFrame.zw + uOutputFrame.xy;
}`;

const WATER_FRAG = `in vec2 vTextureCoord;
in vec2 vScreenPos;

out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uDepthTex;

uniform float uTime;
uniform vec2 uViewportPos;
uniform float uViewportScale;
uniform vec2 uTileHalfSize;
uniform float uCamRotIndex;
uniform vec2 uMapOrigin;
uniform vec2 uMapSize;
uniform float uQuality;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmWaves(vec2 p) {
    float v = 0.0;
    v += 0.55 * valueNoise(p);
    v += 0.30 * valueNoise(p * 2.03 + vec2(11.3, 7.1));
    v += 0.15 * valueNoise(p * 4.11 - vec2(5.7, 13.9));
    return v;
}

vec2 screenToWorldGrid(vec2 screenPos) {
    vec2 worldPos = (screenPos - uViewportPos) / max(uViewportScale, 0.001);
    float rx = (worldPos.x / uTileHalfSize.x + worldPos.y / uTileHalfSize.y) * 0.5;
    float ry = (worldPos.y / uTileHalfSize.y - worldPos.x / uTileHalfSize.x) * 0.5;
    if (uCamRotIndex < 0.5) return vec2(rx, ry);
    if (uCamRotIndex < 1.5) return vec2(ry, -rx);
    if (uCamRotIndex < 2.5) return vec2(-rx, -ry);
    return vec2(-ry, rx);
}

void main() {
    vec2 gridPos = screenToWorldGrid(vScreenPos);
    vec2 depthUv = clamp((gridPos + 0.5 - uMapOrigin) / uMapSize, 0.001, 0.999);
    vec4 depthSample = texture(uDepthTex, depthUv);

    // Fast early-out on solid interior land covered by terrain tiles (~40% fewer shader evaluations)
    if (depthSample.b > 0.98) {
        finalColor = vec4(0.07, 0.35, 0.53, 1.0);
        return;
    }

    float distNorm = depthSample.r;
    float oceanFactor = smoothstep(0.15, 0.88, depthSample.g);

    // Two counter-drifting procedural wave fields locked to world grid coordinates
    vec2 flowA = gridPos * 0.44 + vec2(uTime * 0.22, -uTime * 0.15);
    vec2 flowB = gridPos * 0.72 + vec2(-uTime * 0.17, -uTime * 0.25);
    float wA = fbmWaves(flowA);
    float wB = valueNoise(flowB) * 0.65 + valueNoise(flowB * 2.0) * 0.35;
    float wBase = wA * 0.58 + wB * 0.42;
    float waveHeight = wBase - 0.5;

    // Fast 2-tap normal estimation (saves 4 full fbmWaves calls per pixel)
    float eps = 0.11;
    float wx = valueNoise(flowA + vec2(eps, 0.0)) * 0.58 + valueNoise(flowB + vec2(eps, 0.0)) * 0.42;
    float wy = valueNoise(flowA + vec2(0.0, eps)) * 0.58 + valueNoise(flowB + vec2(0.0, eps)) * 0.42;
    vec3 normal = normalize(vec3((wBase - wx) * 2.4, (wBase - wy) * 2.4, 1.0));

    // Ocean depth gradient: coastal turquoise -> mid cerulean -> deep sapphire
    float shoreDist = max(distNorm, 0.015);
    float effectiveDepth = clamp(shoreDist * 0.94 - waveHeight * 0.03, 0.0, 1.0);
    vec3 shallowCol = vec3(0.12, 0.53, 0.60);
    vec3 midCol = vec3(0.07, 0.35, 0.53);
    vec3 deepCol = vec3(0.03, 0.15, 0.31);
    vec3 oceanCol = effectiveDepth < 0.36
        ? mix(shallowCol, midCol, effectiveDepth / 0.36)
        : mix(midCol, deepCol, (effectiveDepth - 0.36) / 0.64);

    // Calm freshwater pond shading for inland lakes (no turquoise shelf or surf)
    vec3 lakeCol = vec3(0.05, 0.23, 0.36) + vec3(0.012, 0.024, 0.028) * waveHeight;
    vec3 waterCol = mix(lakeCol, oceanCol + vec3(0.025, 0.055, 0.065) * waveHeight, oceanFactor);

    // Sunlight diffuse & wave-crest specular glints (gentler on inland ponds)
    vec3 sunDir = normalize(vec3(0.55, -0.58, 0.60));
    vec3 halfVec = normalize(sunDir + vec3(0.0, 0.0, 1.0));
    float diff = max(dot(normal, sunDir), 0.0);
    float specPower = uQuality > 1.5 ? 64.0 : 32.0;
    float spec = pow(max(dot(normal, halfVec), 0.0), specPower);
    float rippleScale = mix(0.28, 1.0, oceanFactor);
    waterCol += vec3(0.04, 0.08, 0.10) * diff * rippleScale;
    waterCol += vec3(0.85, 0.95, 1.0) * spec * (uQuality > 1.5 ? 0.46 : 0.24) * rippleScale;

    // Only evaluate coastal surf & shoreline foam within the narrow surf zone
    if (shoreDist < 0.26 && oceanFactor > 0.02) {
        float surfNoise = valueNoise(gridPos * 1.15 + vec2(uTime * 0.18, -uTime * 0.14));
        float surfZone = smoothstep(0.24, 0.015, shoreDist) * smoothstep(0.005, 0.032, shoreDist) * oceanFactor;
        float surfWave1 = smoothstep(0.70, 0.96, sin(shoreDist * 48.0 - uTime * 2.1 + surfNoise * 5.2));
        float surfWave2 = smoothstep(0.76, 0.98, sin(shoreDist * 76.0 - uTime * 2.8 + wB * 5.6));
        float surfBreak = smoothstep(0.32, 0.68, surfNoise);
        float surfIntensity = surfZone * surfBreak * clamp(surfWave1 * 0.65 + surfWave2 * 0.40, 0.0, 1.0);
        waterCol = mix(waterCol, vec3(0.89, 0.97, 1.0), surfIntensity * 0.42);

        float shoreLineFoam = smoothstep(0.045, 0.008, shoreDist) * (0.45 + 0.55 * sin(uTime * 1.8 + surfNoise * 4.5)) * oceanFactor;
        waterCol = mix(waterCol, vec3(0.92, 0.98, 1.0), shoreLineFoam * 0.36);
    }

    finalColor = vec4(waterCol, 1.0);
}`;

const COAST_FEATHER_FRAG = `in vec2 vTextureCoord;

out vec4 finalColor;

uniform sampler2D uTexture;

void main() {
    vec4 orig = texture(uTexture, vTextureCoord);
    if (orig.a <= 0.01) {
        finalColor = vec4(0.0);
        return;
    }
    vec3 rawRgb = orig.rgb / orig.a;
    // Keep all dry + damp beach sand (r - b > 0) and feather blue water pixels cleanly into GLSL water below
    float sandKeep = smoothstep(-0.025, 0.035, rawRgb.r - rawRgb.b);
    float outAlpha = orig.a * sandKeep;
    // Slight wet-sand shoreline darkening right at the water boundary
    vec3 outRgb = rawRgb * mix(0.88, 1.0, smoothstep(0.035, 0.11, rawRgb.r - rawRgb.b));
    finalColor = vec4(outRgb * outAlpha, outAlpha);
}`;

function isWaterGround(groundId: number): boolean {
  return (
    groundId === GROUND_ID.DEEP_WATER ||
    groundId === GROUND_ID.SHALLOW_WATER ||
    groundId === GROUND_ID.SHALLOW_DEEP ||
    groundId === GROUND_ID.BEACH_SHALLOW
  );
}

/**
 * Generates an ocean-aware coastal distance map from `MapData`:
 * - `R`: normalized distance from outer-ocean land (`0` on shore -> `1` deep ocean)
 * - `G`: `oceanFactor` (`255` on outer ocean & land, `0` on enclosed inland lakes so ponds stay calm)
 * - `B`: solid land mask (`255` on dry land/grass/beach, `0` on water)
 */
export function buildCoastalDistanceField(map: MapData, padding = 20): CoastalDistanceFieldData {
  const originX = map.bounds.minX - padding;
  const originY = map.bounds.minY - padding;
  const width = map.bounds.maxX - map.bounds.minX + 1 + padding * 2;
  const height = map.bounds.maxY - map.bounds.minY + 1 + padding * 2;
  const count = width * height;

  const isWater = new Uint8Array(count);
  isWater.fill(1); // Padding outside map.tiles is open ocean
  const landMask = new Uint8Array(count);

  for (let i = 0; i < map.tiles.length; i++) {
    const t = map.tiles[i];
    if (!t) continue;
    const lx = t[0] - originX;
    const ly = t[1] - originY;
    if (lx < 0 || ly < 0 || lx >= width || ly >= height) continue;
    const idx = ly * width + lx;
    if (!isWaterGround(t[2])) {
      isWater[idx] = 0;
      landMask[idx] = 255;
    }
  }

  // Flood-fill 4-connected water from map border (0, 0) to isolate open ocean from inland lakes
  const oceanMask = new Uint8Array(count);
  const queue = new Int32Array(count);
  let qHead = 0;
  let qTail = 0;
  if (isWater[0] === 1) {
    oceanMask[0] = 1;
    queue[qTail++] = 0;
  }
  while (qHead < qTail) {
    const idx = queue[qHead++]!;
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) {
      const n = idx - 1;
      if (isWater[n] === 1 && oceanMask[n] === 0) {
        oceanMask[n] = 1;
        queue[qTail++] = n;
      }
    }
    if (x + 1 < width) {
      const n = idx + 1;
      if (isWater[n] === 1 && oceanMask[n] === 0) {
        oceanMask[n] = 1;
        queue[qTail++] = n;
      }
    }
    if (y > 0) {
      const n = idx - width;
      if (isWater[n] === 1 && oceanMask[n] === 0) {
        oceanMask[n] = 1;
        queue[qTail++] = n;
      }
    }
    if (y + 1 < height) {
      const n = idx + width;
      if (isWater[n] === 1 && oceanMask[n] === 0) {
        oceanMask[n] = 1;
        queue[qTail++] = n;
      }
    }
  }

  // Distance field only from land tiles that sit near open ocean (ignoring inland lake shores)
  const dist = new Float32Array(count);
  dist.fill(1e6);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (isWater[idx] !== 0) continue;
      let touchesOcean = false;
      for (let dy = -2; dy <= 2 && !touchesOcean; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (oceanMask[ny * width + nx] === 1) {
            touchesOcean = true;
            break;
          }
        }
      }
      if (touchesOcean) dist[idx] = 0;
    }
  }

  const DIAG = 1.4142135;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      let d = dist[idx]!;
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[idx - 1]! + 1);
      if (y > 0) {
        d = Math.min(d, dist[idx - width]! + 1);
        if (x > 0) d = Math.min(d, dist[idx - width - 1]! + DIAG);
        if (x + 1 < width) d = Math.min(d, dist[idx - width + 1]! + DIAG);
      }
      dist[idx] = d;
    }
  }

  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const idx = y * width + x;
      let d = dist[idx]!;
      if (d === 0) continue;
      if (x + 1 < width) d = Math.min(d, dist[idx + 1]! + 1);
      if (y + 1 < height) {
        d = Math.min(d, dist[idx + width]! + 1);
        if (x + 1 < width) d = Math.min(d, dist[idx + width + 1]! + DIAG);
        if (x > 0) d = Math.min(d, dist[idx + width - 1]! + DIAG);
      }
      dist[idx] = d;
    }
  }

  const rgba = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const isInlandLake = isWater[i] === 1 && oceanMask[i] === 0;
    const norm = Math.min(1, Math.max(0, (dist[i] ?? 14) / 14));
    rgba[p] = Math.round(norm * 255);
    rgba[p + 1] = isInlandLake ? 0 : 255;
    rgba[p + 2] = landMask[i] ?? 0;
    rgba[p + 3] = 255;
  }

  return { width, height, originX, originY, rgba };
}

function cameraRotationIndex(rot: CameraRotation): number {
  switch (rot) {
    case 45:
      return 0;
    case 135:
      return 1;
    case 225:
      return 2;
    case 315:
      return 3;
  }
}

/**
 * Animated PixiJS v8 GLSL water shader layer synced with camera pan/zoom/rotation,
 * ocean-vs-inland-lake distance texture, and separated beach-feathering coast layer.
 */
export class WaterLayer {
  private readonly waterContainer: Container;
  private readonly staticWaterTilemap: Container;
  private readonly coastContainer: Container;
  private readonly backdrop: Sprite;
  private depthSource: BufferImageSource;
  private depthTexture: Texture;
  private readonly filter: Filter;
  private readonly coastFilter: Filter;
  private readonly uniforms: UniformGroup<{
    uTime: { value: number; type: 'f32' };
    uViewportPos: { value: Float32Array; type: 'vec2<f32>' };
    uViewportScale: { value: number; type: 'f32' };
    uTileHalfSize: { value: Float32Array; type: 'vec2<f32>' };
    uCamRotIndex: { value: number; type: 'f32' };
    uMapOrigin: { value: Float32Array; type: 'vec2<f32>' };
    uMapSize: { value: Float32Array; type: 'vec2<f32>' };
    uQuality: { value: number; type: 'f32' };
  }>;
  private readonly tempPt: IsoPoint = { x: 0, y: 0 };
  private quality: GraphicsQuality = 'high';

  constructor(waterContainer: Container, staticWaterTilemap: Container, coastContainer: Container) {
    this.waterContainer = waterContainer;
    this.staticWaterTilemap = staticWaterTilemap;
    this.coastContainer = coastContainer;

    this.backdrop = new Sprite(Texture.WHITE);
    this.backdrop.tint = 0x0b2545;
    this.waterContainer.addChildAt(this.backdrop, 0);

    const initRgba = new Uint8Array([255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0, 255]);
    this.depthSource = new BufferImageSource({
      resource: initRgba,
      width: 2,
      height: 2,
      format: 'rgba8unorm',
      scaleMode: 'linear',
      addressMode: 'clamp-to-edge',
      alphaMode: 'no-premultiply-alpha',
    });
    this.depthTexture = new Texture({ source: this.depthSource });

    this.uniforms = new UniformGroup({
      uTime: { value: 0, type: 'f32' },
      uViewportPos: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
      uViewportScale: { value: 1, type: 'f32' },
      uTileHalfSize: { value: new Float32Array([TILE_HALF_WIDTH, TILE_HALF_HEIGHT]), type: 'vec2<f32>' },
      uCamRotIndex: { value: 0, type: 'f32' },
      uMapOrigin: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
      uMapSize: { value: new Float32Array([100, 100]), type: 'vec2<f32>' },
      uQuality: { value: 2, type: 'f32' },
    });

    const glProgram = GlProgram.from({
      vertex: DEFAULT_FILTER_VERT,
      fragment: WATER_FRAG,
      name: 'uh-water-shader',
    });

    this.filter = new Filter({
      glProgram,
      resources: {
        waterUniforms: this.uniforms,
        uDepthTex: this.depthTexture.source,
      },
      antialias: 'off',
      resolution: 0.75,
      clipToViewport: true,
    });
    this.waterContainer.filters = [this.filter];

    const coastProgram = GlProgram.from({
      vertex: DEFAULT_FILTER_VERT,
      fragment: COAST_FEATHER_FRAG,
      name: 'uh-coast-feather',
    });
    this.coastFilter = new Filter({
      glProgram: coastProgram,
      antialias: 'off',
      clipToViewport: true,
    });
    this.coastContainer.filters = [this.coastFilter];

    this.applyQuality();
  }

  setQuality(quality: GraphicsQuality): void {
    if (this.quality === quality) return;
    this.quality = quality;
    this.applyQuality();
  }

  private applyQuality(): void {
    if (this.quality === 'low') {
      this.backdrop.visible = false;
      this.staticWaterTilemap.visible = true;
      this.filter.enabled = false;
      this.coastFilter.enabled = false;
    } else {
      this.backdrop.visible = true;
      this.staticWaterTilemap.visible = false;
      this.uniforms.uniforms.uQuality = this.quality === 'high' ? 2 : 1;
      this.filter.enabled = true;
      this.coastFilter.enabled = true;
    }
  }

  setMap(map: MapData): void {
    const field = buildCoastalDistanceField(map, 20);
    const oldTex = this.depthTexture;
    this.depthSource = new BufferImageSource({
      resource: field.rgba,
      width: field.width,
      height: field.height,
      format: 'rgba8unorm',
      scaleMode: 'linear',
      addressMode: 'clamp-to-edge',
      alphaMode: 'no-premultiply-alpha',
    });
    this.depthTexture = new Texture({ source: this.depthSource });
    this.filter.resources.uDepthTex = this.depthTexture.source;
    oldTex.destroy(true);

    this.uniforms.uniforms.uMapOrigin[0] = field.originX;
    this.uniforms.uniforms.uMapOrigin[1] = field.originY;
    this.uniforms.uniforms.uMapSize[0] = field.width;
    this.uniforms.uniforms.uMapSize[1] = field.height;

    gridToScreen(field.originX, field.originY, 45, this.tempPt);
  }

  /** Zero-allocation per-frame uniform and ocean-quad synchronization. */
  update(elapsedMs: number, camRot: CameraRotation, viewport: Viewport, _screenWidth: number, _screenHeight: number): void {
    if (this.quality === 'low') return;

    const pad = Math.max(128, 128 / Math.max(viewport.scale.x, 0.1));
    this.backdrop.position.set(viewport.left - pad, viewport.top - pad);
    this.backdrop.width = viewport.worldScreenWidth + pad * 2;
    this.backdrop.height = viewport.worldScreenHeight + pad * 2;

    const u = this.uniforms.uniforms;
    u.uTime = elapsedMs * 0.001;
    u.uViewportPos[0] = viewport.x;
    u.uViewportPos[1] = viewport.y;
    u.uViewportScale = viewport.scale.x;
    u.uCamRotIndex = cameraRotationIndex(camRot);
  }

  destroy(): void {
    this.waterContainer.filters = null;
    this.coastContainer.filters = null;
    this.filter.destroy(true);
    this.coastFilter.destroy(true);
    this.depthTexture.destroy(true);
    this.backdrop.destroy();
  }
}
