import { TilemapPipe } from '@pixi/tilemap';
import { Matrix } from 'pixi.js';

interface GlobalUniformDataLike {
  projectionMatrix: Matrix;
  worldTransformMatrix: Matrix;
  offset: { x: number; y: number };
}

interface GlobalUniformsLike {
  globalUniformData?: GlobalUniformDataLike;
  uniformGroup?: {
    uniforms?: {
      uProjectionMatrix?: Matrix;
      uWorldTransformMatrix?: Matrix;
    };
  };
  _activeUniforms?: Array<{
    uniforms?: {
      uProjectionMatrix?: Matrix;
      uWorldTransformMatrix?: Matrix;
    };
  }>;
}

interface TilemapPipeRuntime {
  renderer: {
    globalUniforms: GlobalUniformsLike;
  };
  tileAnim: [number, number];
  adaptor: {
    pipe_uniforms: {
      uniforms: {
        u_proj_trans: Matrix;
        u_anim_frame: Float32Array;
      };
      update: () => void;
    };
    execute: (pipe: unknown, tilemap: unknown) => void;
  };
}

interface TilemapRuntime {
  isRenderable: boolean;
  groupBlendMode: string;
  state: { blendMode: string };
  worldTransform: Matrix;
  compositeParent?: boolean;
  parent?: { tileAnim?: [number, number] };
}

const PATCHED_SYMBOL = Symbol.for('uh.tilemapPipeUniformsPatched');
const scratchWorldMatrix = new Matrix();

/**
 * Patches `@pixi/tilemap`'s `TilemapPipe.prototype.execute` for PixiJS v8 filter stacks.
 *
 * Upstream `@pixi/tilemap@5.0.0` reads `renderer.globalUniforms._activeUniforms.at(-1)`,
 * which is an append-only frame pool that is NOT popped when `FilterSystem.pop()` finishes
 * an earlier sibling filter (such as `coastFilter`). Once a filtered layer's clipped bounds
 * stop filling the full screen during camera panning, subsequent unfiltered tilemaps
 * (`terrainTilemap`) inherit the stale filter offset and projection matrix, shifting land
 * away from the coast, water, and entity sprites.
 *
 * Reading `globalUniforms.globalUniformData` (with offset subtracted) always reflects the
 * active render target on both WebGL and WebGPU with zero per-frame allocations.
 */
export function patchTilemapPipeUniforms(): void {
  const proto = TilemapPipe.prototype as unknown as Record<symbol, boolean> & {
    execute: (this: TilemapPipeRuntime, instruction: { tilemap: TilemapRuntime }) => void;
  };
  if (proto[PATCHED_SYMBOL]) return;
  proto[PATCHED_SYMBOL] = true;

  proto.execute = function patchedExecute(this: TilemapPipeRuntime, { tilemap }: { tilemap: TilemapRuntime }): void {
    if (!tilemap.isRenderable) return;

    tilemap.state.blendMode = tilemap.groupBlendMode;
    const { pipe_uniforms } = this.adaptor;
    const uProjTrans = pipe_uniforms.uniforms.u_proj_trans;
    const globalUniforms = this.renderer.globalUniforms;
    const gd = globalUniforms.globalUniformData;

    if (gd) {
      scratchWorldMatrix.copyFrom(gd.worldTransformMatrix);
      scratchWorldMatrix.tx -= gd.offset.x;
      scratchWorldMatrix.ty -= gd.offset.y;
      gd.projectionMatrix.copyTo(uProjTrans).append(scratchWorldMatrix).append(tilemap.worldTransform);
    } else {
      const uGlobal =
        globalUniforms.uniformGroup?.uniforms ??
        globalUniforms._activeUniforms?.at(-1)?.uniforms;
      if (uGlobal?.uProjectionMatrix && uGlobal.uWorldTransformMatrix) {
        uGlobal.uProjectionMatrix
          .copyTo(uProjTrans)
          .append(uGlobal.uWorldTransformMatrix)
          .append(tilemap.worldTransform);
      }
    }

    let animFrame = this.tileAnim;
    if (tilemap.compositeParent && tilemap.parent?.tileAnim) {
      animFrame = tilemap.parent.tileAnim;
    }
    const { u_anim_frame } = pipe_uniforms.uniforms;
    u_anim_frame[0] = animFrame[0];
    u_anim_frame[1] = animFrame[1];

    pipe_uniforms.update();
    this.adaptor.execute(this, tilemap);
  };
}
