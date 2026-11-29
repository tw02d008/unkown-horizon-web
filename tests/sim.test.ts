import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/shared/constants';
import { SeededPRNG } from '../src/sim/core/SeededPRNG';
import { SimLoop } from '../src/sim/core/SimLoop';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectTsFiles(p));
    else if (ent.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('SeededPRNG & SimLoop', () => {
  it('produces identical sequences for identical seeds', () => {
    const a = new SeededPRNG(1602);
    const b = new SeededPRNG(1602);
    for (let i = 0; i < 100; i++) {
      expect(a.next()).toBe(b.next());
    }
    expect(a.getState()).toBe(b.getState());
  });

  it('keeps nextInt within inclusive bounds', () => {
    const rng = new SeededPRNG(42);
    for (let i = 0; i < 200; i++) {
      const val = rng.nextInt(3, 7);
      expect(val).toBeGreaterThanOrEqual(3);
      expect(val).toBeLessThanOrEqual(7);
      expect(Number.isInteger(val)).toBe(true);
    }
  });

  it('steps deterministically at 16 TPS and respects pause', () => {
    const loop = new SimLoop(99);
    expect(loop.tickRate).toBe(TICK_RATE);
    const seen: number[] = [];
    loop.register((tick, prng) => {
      seen.push(tick + prng.next());
    });
    expect(loop.step()).toBe(1);
    loop.setPaused(true);
    expect(loop.step()).toBe(1);
    loop.setPaused(false);
    expect(loop.step()).toBe(2);
    expect(seen).toHaveLength(2);
  });

  it('enforces strict simulation isolation (no Pixi, DOM, Math.random, Date.now)', () => {
    const simDir = path.resolve(process.cwd(), 'src/sim');
    const files = collectTsFiles(simDir);
    expect(files.length).toBeGreaterThan(0);

    const forbidden = [
      /from\s+['"]pixi\.js['"]/,
      /from\s+['"]pixi-viewport['"]/,
      /from\s+['"]@pixi\//,
      /\bwindow\b/,
      /\bdocument\b/,
      /\bMath\.random\b/,
      /\bDate\.now\b/,
    ];

    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      for (const pattern of forbidden) {
        expect(text, `Forbidden pattern ${pattern} in ${file}`).not.toMatch(pattern);
      }
    }
  });
});
