import type { Pixels } from '@/lib/sample';

/** Pixels from `start` up to, not including, `end`. */
export type Span = [start: number, end: number];

/** How far colours can differ, per channel, and still count as the same surface. */
const SAME = 16;
/** Steps this small in a row are a gradient. */
const SMOOTH = 4;
/** Smaller marks than this, in both directions, can't be read. */
const READABLE = 3;

/**
 * Finds what an outline hides completely: marks on the original image that lie under it and don't
 * continue into view. A frame drawn on plain background hides nothing, and neither does one that
 * crosses a line or a panel, because the same colour goes on next to it. This goes by what is under the
 * outline, not its width, because a narrow one can cover a whole line of small text.
 *
 * `rows` gives the outline's pixels on each row of the original image, from `top` down.
 */
export function hiddenByOutline(pixels: Pixels, rows: Span[][], top: number): Map<number, Span[]> {
  const found = new Map<number, Span[]>(), { data, width, height } = pixels;
  const xs = rows.flatMap(spans => spans.flat());
  if (!xs.length) return found;
  const left = xs.reduce((a, b) => Math.min(a, b)), across = xs.reduce((a, b) => Math.max(a, b)) - left;
  const VISIBLE = 0, COVERED = 1, SEEN = 2, BETWEEN = 3;
  const state = new Uint8Array(across * rows.length), covered: number[] = [];
  rows.forEach((spans, r) => {
    if (top + r < 0 || top + r >= height) return;
    for (const [a, b] of spans) for (let x = Math.max(a, 0); x < Math.min(b, width); x++) { state[r * across + x - left] = COVERED; covered.push((top + r) * width + x); }
  });
  const stateOf = (x: number, y: number) => x < left || x >= left + across || y < top || y >= top + rows.length ? VISIBLE : state[(y - top) * across + x - left];
  const setState = (at: number, value: number) => { state[(Math.floor(at / width) - top) * across + at % width - left] = value; };
  const inImage = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  /** A channel as it counts here: see-through pixels fade to nothing, whatever colour they hold. */
  const channel = (at: number, c: number) => c === 3 ? data[at * 4 + 3] : data[at * 4 + c] * data[at * 4 + 3] / 255;
  const alike = (a: number, b: number, by: number) => {
    for (let c = 0; c < 4; c++) if (Math.abs(channel(a, c) - channel(b, c)) > by) return false;
    return true;
  };
  const sides = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  // Follow each colour from the pixels in view on either side in under the outline.
  const queue: number[] = [], from: number[] = [];
  const see = (at: number, colour: number) => { setState(at, SEEN); queue.push(at); from.push(colour); };
  for (const at of covered) {
    const x = at % width, y = Math.floor(at / width);
    for (const [dx, dy] of sides) {
      if (!inImage(x + dx, y + dy) || stateOf(x + dx, y + dy) !== VISIBLE) continue;
      const next = (y + dy) * width + x + dx;
      if (alike(at, next, SAME)) { see(at, next); break; }
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i], x = at % width, y = Math.floor(at / width);
    for (const [dx, dy] of sides) {
      if (!inImage(x + dx, y + dy) || stateOf(x + dx, y + dy) !== COVERED) continue;
      const next = (y + dy) * width + x + dx;
      if (alike(next, from[i], SAME)) see(next, from[i]); else if (alike(next, at, SMOOTH)) see(next, at);
    }
  }

  // The soft edge between two colours that are both in view isn't content of its own.
  const rest = covered.filter(at => stateOf(at % width, Math.floor(at / width)) === COVERED);
  const between = rest.filter(at => {
    const x = at % width, y = Math.floor(at / width), low = [255, 255, 255, 255], high = [0, 0, 0, 0];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!inImage(x + dx, y + dy) || stateOf(x + dx, y + dy) === COVERED) continue;
      for (let c = 0; c < 4; c++) { const v = channel((y + dy) * width + x + dx, c); low[c] = Math.min(low[c], v); high[c] = Math.max(high[c], v); }
    }
    return low.every((v, c) => channel(at, c) >= v - SAME && channel(at, c) <= high[c] + SAME);
  });
  for (const at of between) setState(at, BETWEEN);

  // What is left hangs together as marks. Keep the ones big enough to read.
  for (const first of rest) {
    if (stateOf(first % width, Math.floor(first / width)) !== COVERED) continue;
    const mark = [first];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    setState(first, BETWEEN);
    for (let i = 0; i < mark.length; i++) {
      const x = mark[i] % width, y = Math.floor(mark[i] / width);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!inImage(x + dx, y + dy) || stateOf(x + dx, y + dy) !== COVERED) continue;
        const next = (y + dy) * width + x + dx;
        setState(next, BETWEEN); mark.push(next);
      }
    }
    if (Math.max(x1 - x0, y1 - y0) + 1 < READABLE) continue;
    for (const at of mark) {
      const y = Math.floor(at / width), row = found.get(y) ?? [];
      row.push([at % width, at % width + 1]); found.set(y, row);
    }
  }
  return found;
}
