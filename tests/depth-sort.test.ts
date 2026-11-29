import { describe, expect, it } from 'vitest';
import { CAMERA_ROTATIONS } from '../src/shared/constants';
import { DepthSorter, type DepthSortable } from '../src/render/iso/DepthSort';
import { footprintToViewBounds } from '../src/render/iso/IsoMath';

function makeSortable(
  id: number,
  gx: number,
  gy: number,
  w: number,
  h: number,
  rotation: (typeof CAMERA_ROTATIONS)[number],
): DepthSortable {
  const bounds = { vx0: 0, vx1: 0, vy0: 0, vy1: 0 };
  footprintToViewBounds(gx, gy, w, h, rotation, bounds);
  return {
    id,
    vx0: bounds.vx0,
    vx1: bounds.vx1,
    vy0: bounds.vy0,
    vy1: bounds.vy1,
    zOrder: 0,
  };
}

describe('DepthSorter', () => {
  it('sorts a 1x4 building before a 1x1 cart in front of its +x wall (where naive y-sort fails)', () => {
    const sorter = new DepthSorter();
    // 1x4 building at [0, 1) x [0, 4) -> screen center (-1.5)*32 = -48, (2.0)*16 = 32
    // 1x1 cart at [1, 2) x [0, 1) -> screen center (1)*32 = 32, (1)*16 = 16 (smaller screen Y than building!)
    const building = makeSortable(1, 0, 0, 1, 4, 45);
    const cartInFront = makeSortable(2, 1, 0, 1, 1, 45);
    const items = [cartInFront, building];

    sorter.sort(items);
    expect(items.map((item) => item.id)).toEqual([1, 2]);
  });

  it('sorts a 5x5 mountain cleanly relative to surrounding 1x1 trees across all 4 rotations', () => {
    const sorter = new DepthSorter();
    for (const rot of CAMERA_ROTATIONS) {
      const mountain = makeSortable(100, 10, 10, 5, 5, rot);
      const backTree = makeSortable(101, 9, 12, 1, 1, rot);
      const frontTree = makeSortable(102, 15, 12, 1, 1, rot);
      const sideBackTree = makeSortable(103, 12, 9, 1, 1, rot);
      const sideFrontTree = makeSortable(104, 12, 15, 1, 1, rot);

      const items = [frontTree, sideFrontTree, mountain, backTree, sideBackTree];
      sorter.sort(items);

      const orderById = new Map(items.map((item, idx) => [item.id, idx]));
      const mIdx = orderById.get(100)!;

      // Verify occlusion invariant: no item with A->B appears after B
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const earlier = items[i]!;
          const later = items[j]!;
          const laterMustPrecedeEarlier =
            (later.vx1 <= earlier.vx0 && later.vy0 < earlier.vy1) ||
            (later.vy1 <= earlier.vy0 && later.vx0 < earlier.vx1);
          expect(laterMustPrecedeEarlier).toBe(false);
        }
      }
      expect(mIdx).toBeGreaterThanOrEqual(0);
    }
  });
});
