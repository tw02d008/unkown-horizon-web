import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { CameraRotation } from '../shared/constants';
import { getGermanBuildingName } from '../shared/deNames';
import type { GameData } from '../shared/types';
import { gridToScreen } from './iso/IsoMath';

export interface BlueprintPlan {
  readonly id: number;
  readonly buildingId: number;
  readonly x: number;
  readonly y: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly rotation: number;
}

const BP_LABEL_STYLE = new TextStyle({
  fontSize: 10,
  fontWeight: 'bold',
  fontFamily: 'system-ui, -apple-system, sans-serif',
  fill: 0xe0f2fe,
  stroke: { color: 0x082f49, width: 2.5 },
});

/**
 * Renders player-planned building blueprints (free ghost outlines) directly on the isometric map.
 * Players can plan entire districts ahead of time and construct blueprints individually or all at once.
 */
export class BlueprintOverlay {
  private readonly container = new Container({ label: 'blueprint-overlay' });
  private readonly gfx = new Graphics({ label: 'blueprint-gfx' });
  private readonly labels = new Container({ label: 'blueprint-labels' });
  private plans: readonly BlueprintPlan[] = [];
  private rotation: CameraRotation = 45;
  private gameData: GameData | null = null;
  private readonly p0 = { x: 0, y: 0 };
  private readonly p1 = { x: 0, y: 0 };
  private readonly p2 = { x: 0, y: 0 };
  private readonly p3 = { x: 0, y: 0 };
  private readonly pc = { x: 0, y: 0 };

  constructor(parent: Container) {
    this.container.addChild(this.gfx, this.labels);
    parent.addChild(this.container);
  }

  setGameData(gameData: GameData): void {
    this.gameData = gameData;
  }

  setPlans(plans: readonly BlueprintPlan[]): void {
    this.plans = plans;
    this.rebuild();
  }

  setRotation(rot: CameraRotation): void {
    if (this.rotation === rot) return;
    this.rotation = rot;
    this.rebuild();
  }

  clear(): void {
    this.plans = [];
    this.gfx.clear();
    for (const c of this.labels.removeChildren()) c.destroy();
  }

  private rebuild(): void {
    this.gfx.clear();
    for (const c of this.labels.removeChildren()) c.destroy();
    if (this.plans.length === 0) return;

    const rot = this.rotation;
    for (const plan of this.plans) {
      const x0 = plan.x - 0.5;
      const y0 = plan.y - 0.5;
      const x1 = plan.x + plan.sizeX - 0.5;
      const y1 = plan.y + plan.sizeY - 0.5;

      gridToScreen(x0, y0, rot, this.p0);
      gridToScreen(x1, y0, rot, this.p1);
      gridToScreen(x1, y1, rot, this.p2);
      gridToScreen(x0, y1, rot, this.p3);

      this.gfx
        .poly([
          this.p0.x, this.p0.y,
          this.p1.x, this.p1.y,
          this.p2.x, this.p2.y,
          this.p3.x, this.p3.y,
        ])
        .fill({ color: 0x38bdf8, alpha: 0.24 })
        .stroke({ color: 0x7dd3fc, width: 2, alpha: 0.9 });

      // Cross diagonal grid mark so blueprints look architectural
      this.gfx
        .moveTo(this.p0.x, this.p0.y)
        .lineTo(this.p2.x, this.p2.y)
        .moveTo(this.p1.x, this.p1.y)
        .lineTo(this.p3.x, this.p3.y)
        .stroke({ color: 0xbae6fd, width: 1, alpha: 0.45 });

      if (plan.sizeX >= 2 || plan.sizeY >= 2) {
        gridToScreen(plan.x + (plan.sizeX - 1) * 0.5, plan.y + (plan.sizeY - 1) * 0.5, rot, this.pc);
        const name = getGermanBuildingName(plan.buildingId, this.gameData ?? undefined);
        const lbl = new Text({ text: `📐 ${name}`, style: BP_LABEL_STYLE });
        lbl.anchor.set(0.5, 0.5);
        lbl.position.set(this.pc.x, this.pc.y);
        this.labels.addChild(lbl);
      }
    }
  }
}
