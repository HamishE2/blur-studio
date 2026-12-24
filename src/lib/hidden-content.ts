import { zoneBounds, type Zone } from '@/components/zone-canvas';
import type { Rect } from '@/lib/alignment-guides';
import { hiddenByOutline, type Span } from '@/lib/outline-cover';
import type { Pixels } from '@/lib/sample';

type Size = { width: number; height: number };
/** Part of a row of the original image that can be seen, and how blurred it is there. 0 is sharp. */
type Piece = { start: number; end: number; blur: number };
type Shape = Pick<Zone, 'shape' | 'radius' | 'w' | 'h'>;

/** A zone in whole pixels, with what its outline leaves uncovered when it has no fill: null for all of it. */
type Placed = Zone & { outline: number; inside: Shape | null };
const place = (zones: Zone[], image: Size): Placed[] => zones.map(zone => {
  const z = { ...zone, ...zoneBounds(zone, image) };
  const outline = z.stroke ? Math.min(z.strokeWidth, z.w / 2, z.h / 2) : 0;
  return { ...z, outline, inside: outline * 2 >= Math.min(z.w, z.h) ? null : { shape: z.shape, radius: Math.max(0, z.radius - outline), w: z.w - outline * 2, h: z.h - outline * 2 } };
});

/** The pixels a shape covers on one row, `middle` below the top of its box, when the box starts at `x`. */
function rowSpan(z: Shape, x: number, middle: number): Span | null {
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
const overlap = (a: Span, b: Span): Span | null => Math.max(a[0], b[0]) < Math.min(a[1], b[1]) ? [Math.max(a[0], b[0]), Math.min(a[1], b[1])] : null;
/** Changes the part of each piece inside `span`: removes it, or blurs it further. */
function change(pieces: Piece[], span: Span | null, blur?: number): Piece[] {
  if (!span) return pieces;
  const [from, to] = span;
  let next: Piece[] | null = null;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (to <= p.start || from >= p.end) { next?.push(p); continue; }
    next ??= pieces.slice(0, i);
    if (from > p.start) next.push({ ...p, end: from });
    if (blur !== undefined) next.push({ start: Math.max(from, p.start), end: Math.min(to, p.end), blur: Math.hypot(p.blur, blur) });
    if (to < p.end) next.push({ ...p, start: to });
  }
  return next ?? pieces;
}
const keep = (pieces: Piece[], span: Span | null): Piece[] => !span ? [] : pieces.flatMap(p => {
  const both = overlap(span, [p.start, p.end]);
  return both ? [{ ...p, start: both[0], end: both[1] }] : [];
});

/** Runs of pixels on a row of the original image that are at least `alpha` opaque. */
type Runs = (row: number, alpha: number) => Span[];
function opaqueRuns(image: Size, pixels: Pixels | null): Runs {
  const all: Span[] = [[0, image.width]], known = new Map<string, Span[]>();
  if (!pixels) return () => all;
  return (row, alpha) => {
    const key = `${row},${alpha}`, seen = known.get(key);
    if (seen) return seen;
    const runs: Span[] = [];
    for (let x = 0, i = row * pixels.width * 4 + 3; x < pixels.width; x++, i += 4) {
      if (pixels.data[i] < alpha) continue;
      const last = runs.at(-1);
      if (last?.[1] === x) last[1] = x + 1; else runs.push([x, x + 1]);
    }
    known.set(key, runs);
    return runs;
  };
}

/** What an outline hides, by where it lies on the original image. A drag asks for the same places again and again. */
const outlines = new WeakMap<Pixels, Map<string, Map<number, Span[]>>>();
function underOutline(z: Placed, x: number, y: number, pixels: Pixels): Map<number, Span[]> {
  let known = outlines.get(pixels);
  if (!known) outlines.set(pixels, known = new Map());
  const key = [x, y, z.w, z.h, z.outline, z.shape, z.radius].join(), done = known.get(key);
  if (done) return done;
  const rows = Array.from({ length: z.h }, (_, row): Span[] => {
    const outer = rowSpan(z, x, row + .5), inner = z.inside && rowSpan(z.inside, x + z.outline, row + .5 - z.outline);
    if (!outer) return [];
    return (inner ? [[outer[0], inner[0]], [inner[1], outer[1]]] as Span[] : [outer]).filter(([a, b]) => b > a);
  });
  if (known.size > 200) known.clear();
  const hidden = hiddenByOutline(pixels, rows, y);
  known.set(key, hidden);
  return hidden;
}

/**
 * Works out what can be seen of the original image with a set of zones, row by row.
 * `solid` is how opaque moved content has to be to count as covering what is under it.
 * With a `crop`, only what is inside it on screen counts as seen.
 */
function scene(list: Zone[], image: Size, runs: Runs, solid: number, crop: Rect | null, pixels: Pixels | null) {
  const zones = place(list, image);
  /**
   * What is left of `pieces` under a zone. `row` is the row on screen. `shift` and `down` go from there to
   * the place on the original image that the pieces came from.
   */
  const under = (pieces: Piece[], z: Placed, row: number, shift: number, down: number): Piece[] => {
    const middle = row + .5 - z.y, outer = rowSpan(z, z.x, middle);
    if (!outer) return pieces;
    const at = ([a, b]: Span): Span => [a + shift, b + shift];
    if (z.kind === 'blur') return change(pieces, at(outer), z.blur);
    if (z.kind === 'lift') {
      // Moved content that is see-through hides nothing.
      const dx = z.x - z.sx, content = runs(z.sy + row - z.y, solid);
      if (content.length === 1 && content[0][0] === 0 && content[0][1] === image.width) return change(pieces, at(outer));
      for (const [a, b] of content) {
        const part = overlap(outer, [a + dx, b + dx]);
        if (part) pieces = change(pieces, at(part));
      }
      return pieces;
    }
    // A box that its own outline fills to the middle is as solid as a fill.
    if (z.fill || !z.inside) return change(pieces, at(outer));
    if (!z.outline || !pixels) return pieces;
    for (const span of underOutline(z, z.x + shift, z.y + down, pixels).get(row + down) ?? []) pieces = change(pieces, span);
    return pieces;
  };
  const cropped = (pieces: Piece[], row: number, shift: number) => !crop ? pieces
    : row < crop.y || row >= crop.y + crop.h ? [] : keep(pieces, [crop.x + shift, crop.x + crop.w + shift]);
  /** Pixels with nothing in them can't show anything. */
  const original = (row: number): Piece[] => runs(row, 1).map(([start, end]) => ({ start, end, blur: 0 }));

  /** What a moved area shows of one row of the original image. */
  const moved = (at: number, row: number): Piece[] => {
    const lift = zones[at];
    const target = row + lift.y - lift.sy, shift = lift.sx - lift.x;
    let pieces = cropped(keep(original(row), rowSpan(lift, lift.sx, row + .5 - lift.sy)), target, shift);
    for (let i = at + 1; i < zones.length && pieces.length; i++) pieces = under(pieces, zones[i], target, shift, row - target);
    return pieces;
  };
  /** The gap a moved area leaves on one row. */
  const gap = (at: number, row: number) => rowSpan(zones[at], zones[at].sx, row + .5 - zones[at].sy);
  /** What one row of the original image still shows in its own place. */
  const inPlace = (row: number): Piece[] => {
    let pieces = cropped(original(row), row, 0);
    zones.forEach((z, i) => { if (z.kind === 'lift') pieces = change(pieces, gap(i, row)); });
    for (const z of zones) pieces = under(pieces, z, row, 0, 0);
    return pieces;
  };
  const rows = new Map<number, Piece[]>();
  const visible = (row: number): Piece[] => {
    let pieces = rows.get(row);
    if (!pieces) rows.set(row, pieces = [...inPlace(row), ...zones.flatMap((z, i) => z.kind === 'lift' ? moved(i, row) : [])]);
    return pieces;
  };
  return { zones, moved, gap, inPlace, visible };
}

type Scene = ReturnType<typeof scene>;

/** A drag compares many states with the same starting point, so that one is kept until it changes. */
let start: { zones: Zone[]; pixels: Pixels | null; seeThrough: boolean; crop: string; runs: Runs; whole: Scene; kept: Scene | null } | null = null;

const source = (z: Zone) => [z.w, z.h, z.sx, z.sy, z.shape, z.radius].join();
const placement = (z: Zone) => [z.x, z.y, source(z)].join();

/** What an edit would bring back: something covered, or something cropped out. */
export type BroughtBack = 'hidden' | 'cropped';

/**
 * Whether going from `before` to `after` makes a moved area bring back part of the original image that
 * couldn't be seen, or was more blurred, everywhere before. That can be in the moved area itself, or in
 * the gap it left once it no longer covers all of it. Only moved areas that were added, changed,
 * restacked or removed count: taking a blur or fill away is a choice to show what is under it.
 * `pixels` is the original image, and `seeThrough` whether any of it is.
 */
export function bringsBack(before: Zone[], after: Zone[], image: Size, pixels: Pixels | null, seeThrough: boolean, crop: Rect | null = null): BroughtBack | null {
  if (![...before, ...after].some(z => z.kind === 'lift')) return null;
  const cropKey = crop ? [crop.x, crop.y, crop.w, crop.h].join() : '';
  if (start?.zones !== before || start.pixels !== pixels || start.seeThrough !== seeThrough || start.crop !== cropKey) {
    const runs = start?.pixels === pixels && start.seeThrough === seeThrough && pixels ? start.runs : opaqueRuns(image, seeThrough ? pixels : null);
    start = {
      zones: before, pixels, seeThrough, crop: cropKey, runs,
      whole: scene(before, image, runs, 128, null, pixels), kept: crop && scene(before, image, runs, 128, crop, pixels),
    };
  }
  const { runs, whole, kept } = start;
  // Covers deleted in the same edit were taken away on purpose, so what they alone hid doesn't count.
  const left = new Set(after.map(z => z.id)), remaining = before.filter(z => z.kind === 'lift' || left.has(z.id));
  /** Compares both states in full, or only inside the crop. */
  const shows = (was: Scene, within: Rect | null) => {
    const uncovered = remaining.length < before.length ? scene(remaining, image, runs, 128, within, pixels) : null;
    return showsMore(was, uncovered, scene(after, image, runs, 255, within, pixels), before, after);
  };
  if (shows(whole, null)) return 'hidden';
  return kept && shows(kept, crop) ? 'cropped' : null;
}

function showsMore(was: Scene, uncovered: Scene | null, now: Scene, before: Zone[], after: Zone[]): boolean {
  /** Whether any of `pieces` is clearer than it was anywhere before. */
  const clearer = (pieces: Piece[], row: number) => pieces.some(piece => {
    let rest = [piece];
    for (const seen of [...was.visible(row), ...(uncovered?.visible(row) ?? [])]) if (seen.blur <= piece.blur) rest = change(rest, [seen.start, seen.end]);
    return rest.length > 0;
  });
  return now.zones.some((lift, i) => {
    if (lift.kind !== 'lift') return false;
    const at = before.findIndex(z => z.id === lift.id);
    if (at >= 0 && placement(before[at]) === placement(after[i])) {
      const wasAbove = new Set(before.slice(at + 1).map(z => z.id));
      if (!after.slice(0, i).some(z => wasAbove.has(z.id))) return false;
    }
    for (let row = lift.sy; row < lift.sy + lift.h; row++) if (clearer(now.moved(i, row), row)) return true;
    return false;
  }) || was.zones.some((lift, i) => {
    if (lift.kind !== 'lift') return false;
    const next = after.find(z => z.id === lift.id);
    if (next && source(before[i]) === source(next)) return false;
    for (let row = lift.sy; row < lift.sy + lift.h; row++) if (clearer(keep(now.inPlace(row), was.gap(i, row)), row)) return true;
    return false;
  });
}
