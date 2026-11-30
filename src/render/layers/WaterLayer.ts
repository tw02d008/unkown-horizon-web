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
    vec4 orig = texture(uTexture, vTextureCoord);
    vec2 gridPos = screenToWorldGrid(vScreenPos);
    vec2 depthUv = clamp((gridPos + 0.5 - uMapOrigin) / uMapSize, 0.001, 0.999);
    vec4 depthSample = texture(uDepthTex, depthUv);

    float distNorm = depthSample.r;
    float isShallowTile = depthSample.g;
    float isLand = depthSample.b;

    // Two counter-drifting procedural wave fields locked to world grid coordinates
    vec2 flowA = gridPos * 0.42 + vec2(uTime * 0.24, -uTime * 0.16);
    vec2 flowB = gridPos * 0.68 + vec2(-uTime * 0.19, -uTime * 0.27);
    float wA = fbmWaves(flowA);
    float wB = fbmWaves(flowB);
    float waveHeight = (wA * 0.58 + wB * 0.42) - 0.5;

    // Analytical finite-difference normal from combined wave octaves
    float eps = 0.09;
    float wx = fbmWaves(flowA + vec2(eps, 0.0)) * 0.58 + fbmWaves(flowB + vec2(eps, 0.0)) * 0.42;
    float wy = fbmWaves(flowA + vec2(0.0, eps)) * 0.58 + fbmWaves(flowB + vec2(0.0, eps)) * 0.42;
    vec3 normal = normalize(vec3((wA * 0.58 + wB * 0.42 - wx) * 2.8, (wA * 0.58 + wB * 0.42 - wy) * 2.8, 1.0));

    // Preserve dry UH beach sand from BEACH_SHALLOW coast transitions and blend cleanly into GLSL surf
    vec3 rawRgb = orig.rgb / max(orig.a, 0.001);
    float drySand = smoothstep(0.08, 0.16, rawRgb.r - rawRgb.b) * smoothstep(0.25, 0.70, orig.a);
    float wetWash = smoothstep(0.16, 0.0, distNorm) * (0.5 + 0.5 * sin(uTime * 2.1 + waveHeight * 5.0));
    vec3 beachRgb = rawRgb * mix(1.0, 0.87, wetWash * 0.42);
    float foamEdge = smoothstep(0.45, 0.78, sin(distNorm * 28.0 - uTime * 2.3 + waveHeight * 3.0)) * smoothstep(0.14, 0.02, distNorm);
    beachRgb = mix(beachRgb, vec3(0.92, 0.97, 1.0), foamEdge * 0.35);

    // Smooth coastal turquoise -> mid cerulean -> deep ocean gradient
    float shoreDist = max(distNorm, 0.018);
    float effectiveDepth = clamp(shoreDist * 0.92 - waveHeight * 0.035, 0.0, 1.0);
    vec3 shallowCol = vec3(0.13, 0.58, 0.64);
    vec3 midCol = vec3(0.07, 0.35, 0.53);
    vec3 deepCol = vec3(0.03, 0.15, 0.31);
    vec3 waterCol = effectiveDepth < 0.38
        ? mix(shallowCol, midCol, effectiveDepth / 0.38)
        : mix(midCol, deepCol, (effectiveDepth - 0.38) / 0.62);

    // Subtle crest/trough shading
    waterCol += vec3(0.03, 0.06, 0.07) * waveHeight;

    // Sunlight diffuse & crisp wave crest specular glints
    vec3 sunDir = normalize(vec3(0.55, -0.58, 0.60));
    vec3 halfVec = normalize(sunDir + vec3(0.0, 0.0, 1.0));
    float diff = max(dot(normal, sunDir), 0.0);
    float specPower = uQuality > 1.5 ? 64.0 : 32.0;
    float spec = pow(max(dot(normal, halfVec), 0.0), specPower);
    waterCol += vec3(0.04, 0.08, 0.11) * diff;
    waterCol += vec3(0.85, 0.95, 1.0) * spec * (uQuality > 1.5 ? 0.52 : 0.28);

    // Animated coastal surf foam lines pulsing toward the beach
    float surfZone = smoothstep(0.26, 0.015, shoreDist) * smoothstep(0.005, 0.03, shoreDist);
    float surfWave1 = smoothstep(0.58, 0.92, sin(shoreDist * 46.0 - uTime * 2.25 + waveHeight * 4.2));
    float surfWave2 = smoothstep(0.70, 0.96, sin(shoreDist * 72.0 - uTime * 3.10 + wB * 5.0));
    float surfIntensity = surfZone * clamp(surfWave1 * 0.72 + surfWave2 * 0.42, 0.0, 1.0);
    waterCol = mix(waterCol, vec3(0.88, 0.96, 1.0), surfIntensity * 0.72);

    // Soft foam ring right at the waterline
    float shoreLineFoam = smoothstep(0.048, 0.012, shoreDist) * (0.55 + 0.45 * sin(uTime * 1.9 + gridPos.x * 1.5 + gridPos.y * 1.5));
    waterCol = mix(waterCol, vec3(0.92, 0.98, 1.0), shoreLineFoam * 0.52);

    vec3 outRgb = mix(waterCol, beachRgb, drySand);
    finalColor = vec4(outRgb, 1.0);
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
 * Generates an 8-neighbor Chamfer distance map texture around island beaches/land
 * for the GLSL water shader (coastal turquoise falloff and animated surf lines).
 */
export function buildCoastalDistanceField(map: MapData, padding = 20): CoastalDistanceFieldData {
  const originX = map.bounds.minX - padding;
  const originY = map.bounds.minY - padding;
  const width = map.bounds.maxX - map.bounds.minX + 1 + padding * 2;
  const height = map.bounds.maxY - map.bounds.minY + 1 + padding * 2;
  const count = width * height;

  const dist = new Float32Array(count);
  dist.fill(1e6);
  const landMask = new Uint8Array(count);
  const shallowMask = new Uint8Array(count);

  for (let i = 0; i < map.tiles.length; i++) {
    const t = map.tiles[i];
    if (!t) continue;
    const lx = t[0] - originX;
    const ly = t[1] - originY;
    if (lx < 0 || ly < 0 || lx >= width || ly >= height) continue;
    const idx = ly * width + lx;
    const groundId = t[2];
    if (!isWaterGround(groundId)) {
      landMask[idx] = 255;
      dist[idx] = 0;
    } else if (groundId === GROUND_ID.BEACH_SHALLOW || groundId === GROUND_ID.SHALLOW_WATER) {
      shallowMask[idx] = 255;
    } else if (groundId === GROUND_ID.SHALLOW_DEEP) {
      shallowMask[idx] = 128;
    }
  }

  const DIAG = 1.4142135;
  // Forward & backward two-pass Chamfer distance transform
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
    const norm = Math.min(1, Math.max(0, (dist[i] ?? 14) / 14));
    rgba[p] = Math.round(norm * 255);
    rgba[p + 1] = shallowMask[i] ?? 0;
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
 * Animated PixiJS v8 GLSL water shader layer synced with camera pan/zoom/rotation
 * and backed by a coastal distance-map texture generated from `MapData`.
 */
export class WaterLayer {
  private waterContainer: Container;
  private readonly staticWaterTilemap: Container;
  private readonly backdrop: Sprite;
  private depthSource: BufferImageSource;
  private depthTexture: Texture;
  private readonly filter: Filter;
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

  constructor(waterContainer: Container, staticWaterTilemap: Container) {
    this.waterContainer = waterContainer;
    this.staticWaterTilemap = staticWaterTilemap;

    this.backdrop = new Sprite(Texture.WHITE);
    this.backdrop.tint = 0x0b2545;
    this.waterContainer.addChildAt(this.backdrop, 0);

    const initRgba = new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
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
      clipToViewport: true,
    });
    this.waterContainer.filters = [this.filter];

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
    } else {
      this.backdrop.visible = true;
      this.staticWaterTilemap.visible = false;
      this.uniforms.uniforms.uQuality = this.quality === 'high' ? 2 : 1;
      this.filter.enabled = true;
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

    const pad = 128;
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
    this.filter.destroy(true);
    this.depthTexture.destroy(true);
    this.backdrop.destroy();
  }
}
