import { TICK_RATE } from '../../shared/constants';
import { SeededPRNG } from './SeededPRNG';

export type TickHandler = (tick: number, prng: SeededPRNG) => void;

/** Fixed-rate (16 TPS) deterministic simulation loop controller. */
export class SimLoop {
  readonly tickRate = TICK_RATE;
  readonly prng: SeededPRNG;
  private tickCount = 0;
  private paused = false;
  private readonly handlers: TickHandler[] = [];

  constructor(seed: number) {
    this.prng = new SeededPRNG(seed);
  }

  getTick(): number {
    return this.tickCount;
  }

  setTick(tick: number): void {
    this.tickCount = Math.max(0, Math.floor(tick));
  }

  isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  register(handler: TickHandler): void {
    this.handlers.push(handler);
  }

  /** Advances the simulation by exactly one deterministic tick. */
  step(): number {
    if (this.paused) return this.tickCount;
    this.tickCount += 1;
    for (let i = 0; i < this.handlers.length; i++) {
      const handler = this.handlers[i];
      if (handler) handler(this.tickCount, this.prng);
    }
    return this.tickCount;
  }
}
