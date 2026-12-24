import { zoneBounds, type Zone } from '@/components/zone-canvas';

type Size = { width: number; height: number };
/** Pixels from `start` up to, not including, `end`. */
type Span = [start: number, end: number];

/** A zone with its box in whole pixels, so rows don't work it out again. */
type Placed = Zone & { covers: boolean };

const place = (zones: Zone[], image: Size): Placed[] => zones.map(z =>
  // Blurs, fills and moved content replace what is under them. Outlines on their own don't.
  ({ ...z, ...zoneBounds(z, image), covers: z.kind !== 'shape' || !!z.fill }));

/** The pixels a zone's shape covers on one row, `middle` below the top of its box, when the box starts at `x`. */
function rowSpan(z: Placed, x: number, middle: number): Span | null {
  if (middle < 0 || middle > z.h) return null;
  let inset = 0;
  if (z.shape === 'ellipse') inset = z.w / 2 * (1 - Math.sqrt(1 - (2 * middle / z.h - 1) ** 2));
  else if (z.radius > 0) {
    const r = Math.min(z.radius, z.w / 2, z.h / 2), past = r - Math.min(middle, z.h - middle);
    if (past > 0) inset = r - Math.sqrt(r * r - past * past);
  }
  const start = Math.ceil(x + inset - .5), end = Math.floor(x + z.w - inset - .5) + 1;
  return end > start ? [start, end] : null;
}
function without(spans: Span[], cut: Span | null): Span[] {
  if (!cut || !spans.some(([a, b]) => cut[1] > a && cut[0] < b)) return spans;
  return spans.flatMap(([a, b]): Span[] => cut[1] <= a || cut[0] >= b ? [[a, b]]
    : [...(cut[0] > a ? [[a, cut[0]] as Span] : []), ...(cut[1] < b ? [[cut[1], b] as Span] : [])]);
}

/** The parts of the moved area `zones[at]` that can be seen where it was moved to, on one row of the original image. */
function shownByLift(zones: Placed[], at: number, row: number): Span[] {
  const lift = zones[at], source = rowSpan(lift, lift.sx, row + .5 - lift.sy);
  if (!source) return [];
  const dx = lift.sx - lift.x, target = row + .5 + lift.y - lift.sy;
  let spans = [source];
  for (let i = at + 1; i < zones.length && spans.length; i++) if (zones[i].covers) spans = without(spans, rowSpan(zones[i], zones[i].x + dx, target - zones[i].y));
  return spans;
}

/** Everything on one row of the original image that can be seen somewhere, in place or in a moved area. */
function visibleRow(zones: Placed[], row: number, image: Size): Span[] {
  let ground: Span[] = [[0, image.width]];
  for (const z of zones) {
    if (z.kind === 'lift') ground = without(ground, rowSpan(z, z.sx, row + .5 - z.sy));
    if (z.covers) ground = without(ground, rowSpan(z, z.x, row + .5 - z.y));
  }
  return [...ground, ...zones.flatMap((z, i) => z.kind === 'lift' ? shownByLift(zones, i, row) : [])];
}

/** A drag compares many states with the same starting point, so its visible rows are kept until that changes. */
let start: { zones: Zone[]; rows: Map<number, Span[]> } | null = null;

const placement = (z: Zone) => [z.x, z.y, z.w, z.h, z.sx, z.sy, z.shape, z.radius].join();

/**
 * Whether going from `before` to `after` makes a moved area show part of the original image that
 * couldn't be seen anywhere before. Only moved areas that were added, changed or restacked count:
 * taking a blur or fill away is a choice to show what is under it.
 */
export function revealsHidden(before: Zone[], after: Zone[], image: Size): boolean {
  if (!after.some(z => z.kind === 'lift')) return false;
  if (start?.zones !== before) start = { zones: before, rows: new Map() };
  const { rows } = start, was = place(before, image), now = place(after, image);
  const visible = (row: number) => {
    let spans = rows.get(row);
    if (!spans) rows.set(row, spans = visibleRow(was, row, image));
    return spans;
  };
  return now.some((lift, i) => {
    if (lift.kind !== 'lift') return false;
    const at = before.findIndex(z => z.id === lift.id);
    if (at >= 0 && placement(before[at]) === placement(after[i])) {
      const wasAbove = new Set(before.slice(at + 1).map(z => z.id));
      if (!after.slice(0, i).some(z => wasAbove.has(z.id))) return false;
    }
    for (let row = lift.sy; row < lift.sy + lift.h; row++) {
      let hidden = shownByLift(now, i, row);
      if (hidden.length) for (const seen of visible(row)) hidden = without(hidden, seen);
      if (hidden.length) return true;
    }
    return false;
  });
}
