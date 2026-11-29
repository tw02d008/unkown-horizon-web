/**
 * Deterministic Mulberry32 PRNG for lockstep-compatible simulation.
 * Replaces non-deterministic RNGs across `src/sim/`.
 */
export class SeededPRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Returns the current internal 32-bit state (for serialization/verification). */
  getState(): number {
    return this.state;
  }

  /** Restores the exact 32-bit internal PRNG state from a saved snapshot. */
  setState(state: number): void {
    this.state = state >>> 0;
  }

  /** Returns a deterministic float in `[0, 1)`. */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns a deterministic integer in `[min, max]` inclusive. */
  nextInt(min: number, max: number): number {
    if (max <= min) return min;
    return min + Math.floor(this.next() * (max - min + 1));
  }
}
