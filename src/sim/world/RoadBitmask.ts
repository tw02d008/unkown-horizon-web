/**
 * Computes Unknown Horizons road/wall neighbor bitmask action names (`a`..`h`, `'single'`),
 * matching `uh-original/horizons/util/tile_orientation.py`.
 */
export function computeRoadAction(
  x: number,
  y: number,
  isRoadAt: (tx: number, ty: number) => boolean,
): string {
  const a = isRoadAt(x, y - 1);
  const b = isRoadAt(x + 1, y);
  const c = isRoadAt(x, y + 1);
  const d = isRoadAt(x - 1, y);

  let action = '';
  if (a) action += 'a';
  if (b) action += 'b';
  if (c) action += 'c';
  if (d) action += 'd';

  if (a && b && isRoadAt(x + 1, y - 1)) action += 'e';
  if (b && c && isRoadAt(x + 1, y + 1)) action += 'f';
  if (c && d && isRoadAt(x - 1, y + 1)) action += 'g';
  if (d && a && isRoadAt(x - 1, y - 1)) action += 'h';

  return action === '' ? 'single' : action;
}
