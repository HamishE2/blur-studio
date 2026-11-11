export type Rect = { x: number; y: number; w: number; h: number };
export type AlignmentGuide = { axis: 'x' | 'y'; value: number };
type Bounds = { minX: number; maxX: number; minY: number; maxY: number };
type Match = { delta: number; value: number };

function nearest(values: number[], targets: number[], threshold: number, coordinate: number, min: number, max: number): Match | null {
  let best: Match | null = null;
  for (const value of values) {
    for (const target of targets) {
      const delta = target - value;
      // Do not display a guide if image/group bounds prevent reaching it.
      if (coordinate + delta < min || coordinate + delta > max) continue;
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) {
        best = { delta, value: target };
      }
    }
  }
  return best;
}

/** Snap against stationary zones only, within eight screen pixels. */
export function snapRect(
  rect: Rect,
  zones: (Rect & { id: string })[],
  excluded: string[],
  zoom: number,
  mode: 'move' | 'resize' | 'point',
  bounds: Bounds,
): { rect: Rect; guides: AlignmentGuide[] } {
  const stationary = zones.filter(zone => !excluded.includes(zone.id));
  const xs = stationary.flatMap(zone => [zone.x, zone.x + zone.w / 2, zone.x + zone.w]);
  const ys = stationary.flatMap(zone => [zone.y, zone.y + zone.h / 2, zone.y + zone.h]);
  const threshold = 8 / Math.max(zoom, .02);
  const resize = mode === 'resize';
  const x = resize ? rect.x + rect.w : rect.x;
  const y = resize ? rect.y + rect.h : rect.y;
  const xMarkers = mode === 'move' ? [x, x + rect.w / 2, x + rect.w] : [x];
  const yMarkers = mode === 'move' ? [y, y + rect.h / 2, y + rect.h] : [y];
  const bx = nearest(xMarkers, xs, threshold, x, bounds.minX, bounds.maxX);
  const by = nearest(yMarkers, ys, threshold, y, bounds.minY, bounds.maxY);
  const next = { ...rect };
  if (resize) {
    if (bx) next.w += bx.delta;
    if (by) next.h += by.delta;
  } else {
    if (bx) next.x += bx.delta;
    if (by) next.y += by.delta;
  }
  const guides: AlignmentGuide[] = [];
  if (bx) guides.push({ axis: 'x', value: bx.value });
  if (by) guides.push({ axis: 'y', value: by.value });
  return { rect: next, guides };
}
