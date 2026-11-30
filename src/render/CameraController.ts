import type { Application, Container } from 'pixi.js';
import { Viewport } from 'pixi-viewport';
import { ASSET_SCALE, type CameraRotation } from '../shared/constants';
import { gridToScreen, screenToGrid, stepCameraRotation, type IsoPoint } from './iso/IsoMath';

/**
 * Wraps `pixi-viewport` for smooth pan/zoom/pinch, WASD/arrow scrolling,
 * and center-preserving 4-way isometric rotation (45 / 135 / 225 / 315).
 */
export class CameraController {
  readonly viewport: Viewport;
  private rotation: CameraRotation = 45;
  private readonly keysDown = new Set<string>();
  private readonly tempGrid: IsoPoint = { x: 0, y: 0 };
  private readonly tempScreen: IsoPoint = { x: 0, y: 0 };
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onResizeBound: () => void;
  private readonly onWindowWheelBound: (e: WheelEvent) => void;
  private onRotateCallback?: (rotation: CameraRotation) => void;

  constructor(app: Application, worldRoot: Container) {
    this.viewport = new Viewport({
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
      worldWidth: 16384,
      worldHeight: 16384,
      events: app.renderer.events,
      ticker: app.ticker,
      disableOnContextMenu: true,
      passiveWheel: false,
    });

    this.viewport.addChild(worldRoot);
    this.viewport
      .drag()
      .pinch()
      .wheel({ smooth: 5, trackpadPinch: true })
      .decelerate({ friction: 0.9 })
      .clampZoom({ minScale: 0.25 / ASSET_SCALE, maxScale: 2.0 });
    this.viewport.setZoom(1 / ASSET_SCALE, true);

    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onKeyUpBound = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.onResizeBound = () => {
      const w = Math.round(window.visualViewport?.width ?? window.innerWidth);
      const h = Math.round(window.visualViewport?.height ?? window.innerHeight);
      this.viewport.resize(w, h);
    };
    this.onWindowWheelBound = (e: WheelEvent) => {
      // Prevent Chrome trackpad pinch / Ctrl+Wheel from zooming the browser Visual Viewport over the fixed HUD
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('wheel', this.onWindowWheelBound, { passive: false });
    window.visualViewport?.addEventListener('resize', this.onResizeBound);
  }

  setOnRotate(cb: (rotation: CameraRotation) => void): void {
    this.onRotateCallback = cb;
  }

  setDragEnabled(enabled: boolean): void {
    if (enabled) {
      this.viewport.plugins.resume('drag');
    } else {
      this.viewport.plugins.pause('drag');
    }
  }

  getRotation(): CameraRotation {
    return this.rotation;
  }

  getZoom(): number {
    return this.viewport.scaled;
  }

  getCenterGrid(out: IsoPoint): IsoPoint {
    const center = this.viewport.center;
    screenToGrid(center.x, center.y, this.rotation, out);
    return out;
  }

  centerOnGrid(gx: number, gy: number): void {
    gridToScreen(gx, gy, this.rotation, this.tempScreen);
    this.viewport.moveCenter(this.tempScreen.x, this.tempScreen.y);
  }

  screenClientToGrid(clientX: number, clientY: number, out: IsoPoint): IsoPoint {
    const worldPt = this.viewport.toWorld(clientX, clientY);
    screenToGrid(worldPt.x, worldPt.y, this.rotation, out);
    out.x = Math.round(out.x);
    out.y = Math.round(out.y);
    return out;
  }

  rotateBy(delta: 1 | -1): CameraRotation {
    const center = this.viewport.center;
    screenToGrid(center.x, center.y, this.rotation, this.tempGrid);
    this.rotation = stepCameraRotation(this.rotation, delta);
    this.onRotateCallback?.(this.rotation);
    gridToScreen(this.tempGrid.x, this.tempGrid.y, this.rotation, this.tempScreen);
    this.viewport.moveCenter(this.tempScreen.x, this.tempScreen.y);
    return this.rotation;
  }

  /** Zero-allocation per-frame keyboard pan update. */
  update(dtSeconds: number): void {
    let dx = 0;
    let dy = 0;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) dy -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) dy += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) dx -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) dx += 1;

    if (dx !== 0 || dy !== 0) {
      const panSpeed = ((650 * ASSET_SCALE) / this.viewport.scaled) * dtSeconds;
      const c = this.viewport.center;
      this.viewport.moveCenter(c.x + dx * panSpeed, c.y + dy * panSpeed);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    if (e.code === 'KeyQ' && !e.repeat) {
      this.rotateBy(-1);
      return;
    }
    if (e.code === 'KeyE' && !e.repeat) {
      this.rotateBy(1);
      return;
    }
    this.keysDown.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('wheel', this.onWindowWheelBound);
    window.visualViewport?.removeEventListener('resize', this.onResizeBound);
    this.viewport.destroy();
  }
}
