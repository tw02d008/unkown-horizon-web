import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import { ASSET_SCALE, type CameraRotation } from '../shared/constants';
import { gridToScreen } from './iso/IsoMath';
import type { BuildingStatusBadge, BuildingStatusBadgeKind } from '../shared/types';

interface BadgeVisual {
  readonly icon: string;
  readonly stroke: number;
  readonly fill: number;
  readonly highPriority: boolean;
}

const BADGE_STYLE: Record<BuildingStatusBadgeKind, BadgeVisual> = {
  fire: { icon: '🔥', stroke: 0xef4444, fill: 0x450a0a, highPriority: true },
  plague: { icon: '☣', stroke: 0xc084fc, fill: 0x3b0764, highPriority: true },
  upgrade_ready: { icon: '⬆', stroke: 0x4ade80, fill: 0x052e16, highPriority: true },
  no_road: { icon: '🛣', stroke: 0xf97316, fill: 0x431407, highPriority: false },
  missing_input: { icon: '⚠', stroke: 0xfbbf24, fill: 0x451a03, highPriority: false },
  storage_full: { icon: '📦', stroke: 0xf59e0b, fill: 0x451a03, highPriority: false },
  paused: { icon: '⏸', stroke: 0x38bdf8, fill: 0x082f49, highPriority: false },
};

const ICON_TEXT_STYLE = new TextStyle({
  fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
  fontSize: 13,
  fontWeight: '700',
  fill: 0xffffff,
  align: 'center',
});

interface RenderedBadge {
  readonly node: Container;
  readonly baseY: number;
  readonly phase: number;
  readonly highPriority: boolean;
}

/**
 * Renders crisp floating status icons directly above player buildings on the map
 * (missing road, missing input, storage full, paused, upgrade ready, fire, plague)
 * so bottlenecks and upgrade opportunities are visible at a glance.
 */
export class StatusBadgeOverlay {
  private readonly container = new Container({ label: 'building-status-badges' });
  private items: RenderedBadge[] = [];
  private lastBadges: readonly BuildingStatusBadge[] = [];
  private lastSig = '';
  private lastRot: CameraRotation = 45;
  private readonly pt = { x: 0, y: 0 };

  constructor(parent: Container) {
    parent.addChild(this.container);
  }

  setBadges(badges: readonly BuildingStatusBadge[], rot: CameraRotation): void {
    const sig =
      `${rot}|` +
      badges.map((b) => `${b.buildingId}:${b.kind}:${b.x},${b.y}`).join(';');
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.lastBadges = badges;
    this.lastRot = rot;
    this.rebuild();
  }

  setRotation(rot: CameraRotation): void {
    if (rot === this.lastRot) return;
    this.lastRot = rot;
    this.lastSig = '';
    this.rebuild();
  }

  clear(): void {
    this.lastBadges = [];
    this.lastSig = '';
    for (const child of this.container.removeChildren()) {
      child.destroy({ children: true });
    }
    this.items = [];
  }

  private lastAnimMs = -1000;

  animate(elapsedMs: number, zoom = 1): void {
    if (this.items.length === 0) return;
    if (elapsedMs - this.lastAnimMs < 50) return;
    this.lastAnimMs = elapsedMs;
    const showAll = zoom >= 0.48;
    for (const item of this.items) {
      item.node.visible = item.highPriority || showAll;
      if (!item.node.visible) continue;
      item.node.y = item.baseY + Math.sin(elapsedMs * 0.0042 + item.phase) * 2.4;
    }
  }

  private rebuild(): void {
    for (const child of this.container.removeChildren()) {
      child.destroy({ children: true });
    }
    this.items = [];

    for (const badge of this.lastBadges) {
      const visual = BADGE_STYLE[badge.kind];
      const cx = badge.x + (badge.sizeX - 1) * 0.5;
      const cy = badge.y + (badge.sizeY - 1) * 0.5;
      gridToScreen(cx, cy, this.lastRot, this.pt);

      const node = new Container();
      const baseY = this.pt.y - (32 + Math.max(badge.sizeX, badge.sizeY) * 6) * ASSET_SCALE;
      node.x = this.pt.x;
      node.y = baseY;

      const bg = new Graphics();
      bg.circle(0, 0, 12.5)
        .fill({ color: visual.fill, alpha: 0.88 })
        .stroke({ color: visual.stroke, width: 2, alpha: 0.96 });
      // Subtle pointer triangle beneath circle
      bg.poly([-4, 11, 4, 11, 0, 16]).fill({ color: visual.stroke, alpha: 0.92 });
      node.addChild(bg);

      const txt = new Text({ text: visual.icon, style: ICON_TEXT_STYLE });
      txt.anchor.set(0.5, 0.52);
      txt.y = -0.5;
      node.addChild(txt);

      this.container.addChild(node);
      this.items.push({
        node,
        baseY,
        phase: (badge.buildingId * 1.37) % (Math.PI * 2),
        highPriority: visual.highPriority,
      });
    }
  }
}
