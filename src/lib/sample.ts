import type { Rect } from '@/lib/alignment-guides';

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

export function readPixels(element: HTMLImageElement | HTMLCanvasElement, width: number, height: number): Pixels | null {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(element, 0, 0);
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}

export function hasTransparency(p: Pixels): boolean {
  for (let i = 3; i < p.data.length; i += 4) if (p.data[i] < 255) return true;
  return false;
}

const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** The colour of one pixel as it looks on white, so see-through parts aren't black. */
export function pixelColor(p: Pixels, x: number, y: number): string {
  const i = (clamp(Math.floor(y), 0, p.height - 1) * p.width + clamp(Math.floor(x), 0, p.width - 1)) * 4;
  const a = p.data[i + 3] / 255, onWhite = (v: number) => Math.round(v * a + 255 * (1 - a));
  return toHex(onWhite(p.data[i]), onWhite(p.data[i + 1]), onWhite(p.data[i + 2]));
}

/**
 * Colour of the ring of pixels just outside a rectangle. Flat backgrounds (UI screenshots)
 * return their exact colour; mixed surroundings fall back to the per-channel median.
 * Sides that lie on the edge of the image have nothing outside them, so they're left out.
 * See-through pixels have no colour to match, so they're left out too, and with nothing visible around it's white.
 * A rectangle covering the whole image has only its own outermost pixels to go by.
 */
export function edgeColor(p: Pixels, rect: Rect): string {
  const x0 = Math.round(rect.x) - 1, y0 = Math.round(rect.y) - 1;
  const x1 = Math.round(rect.x + rect.w), y1 = Math.round(rect.y + rect.h);
  const step = Math.max(1, Math.floor((2 * (x1 - x0 + y1 - y0)) / 4000));
  const counts = new Map<number, number>();
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const whole = x0 < 0 && y0 < 0 && x1 >= p.width && y1 >= p.height;
  const add = (x: number, y: number) => {
    if (!whole && (x < 0 || y < 0 || x >= p.width || y >= p.height)) return;
    const i = (clamp(y, 0, p.height - 1) * p.width + clamp(x, 0, p.width - 1)) * 4;
    if (!p.data[i + 3]) return;
    const r = p.data[i], g = p.data[i + 1], b = p.data[i + 2], key = (r << 16) | (g << 8) | b;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    rs.push(r); gs.push(g); bs.push(b);
  };
  for (let x = x0; x <= x1; x += step) { add(x, y0); add(x, y1); }
  for (let y = y0 + 1; y < y1; y += step) { add(x0, y); add(x1, y); }
  if (!rs.length) return '#ffffff';
  let best = 0, bestCount = 0;
  for (const [key, n] of counts) if (n > bestCount) { best = key; bestCount = n; }
  if (bestCount / rs.length >= 0.25) return toHex((best >> 16) & 255, (best >> 8) & 255, best & 255);
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
  return toHex(median(rs), median(gs), median(bs));
}

export function normalizeHex(value: string): string | null {
  const v = value.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(v)) return `#${v}`;
  if (/^[0-9a-f]{3}$/.test(v)) return `#${[...v].map(c => c + c).join('')}`;
  return null;
}
