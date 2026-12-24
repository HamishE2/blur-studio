import type { Canvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { renderZones, type Zone } from '@/components/zone-canvas';
import { imageElement } from './support/canvas';
import { picture, type Box } from './support/app';

const blurZone = ([x, y, w, h]: Box, extra: Partial<Zone> = {}): Zone => ({
  id: 'z', name: 'Blur 1', kind: 'blur', x, y, w, h, sx: x, sy: y, shape: 'rect', radius: 0, blur: 50,
  fill: null, auto: false, stroke: null, strokeWidth: 2, ...extra,
});
function render(source: Canvas, zones: Zone[]) {
  const output = document.createElement('canvas');
  output.width = source.width; output.height = source.height;
  expect(renderZones(output, { url: '', name: '', element: imageElement(source), width: source.width, height: source.height }, zones)).toBe('');
  const { data } = output.getContext('2d')!.getImageData(0, 0, source.width, source.height);
  return (x: number, y: number) => [...data.slice((y * source.width + x) * 4, (y * source.width + x) * 4 + 4)];
}
/** Thin strokes, like text: 2 px on, 6 px off, from (40, 40) to (160, 160). */
const strokes = (color: string) => picture(200, 200, null, Array.from({ length: 15 }, (_, i): [string, ...Box] => [color, 40 + i * 8, 40, 2, 120]));

describe('blur on images with transparency', () => {
  const shapes: [string, Partial<Zone>][] = [['rectangle', {}], ['rounded rectangle', { radius: 30 }], ['ellipse', { shape: 'ellipse' }]];
  const inks: [string, string][] = [['solid', '#000000'], ['half-transparent', 'rgba(0,0,0,0.5)']];
  for (const [shape, extra] of shapes) for (const [ink, color] of inks) {
    it(`leaves no trace of ${ink} strokes under a ${shape}`, () => {
      const at = render(strokes(color), [blurZone([20, 20, 160, 160], extra)]);
      // On a stroke and between strokes must look alike, all the way across the middle.
      for (let x = 48; x <= 144; x += 8) for (const y of [60, 100, 140])
        expect(Math.abs(at(x, y)[3] - at(x + 4, y)[3]), `alpha step at ${x}, ${y}`).toBeLessThanOrEqual(4);
      expect(at(100, 100)[3], 'the blurred copy is there').toBeGreaterThan(5);
    });
  }

  it('leaves pixels outside the zone alone', () => {
    const at = render(strokes('#000000'), [blurZone([100, 20, 80, 160])]);
    expect(at(48, 100)).toEqual([0, 0, 0, 255]);
    expect(at(52, 100)).toEqual([0, 0, 0, 0]);
  });
});

it('keeps an opaque image opaque at every blur size', () => {
  const source = picture(200, 200, '#3366cc', [['#ffffff', 60, 60, 40, 40]]);
  for (const blur of [1, 2, 3, 5, 8, 12, 20, 33, 50]) {
    const at = render(source, [blurZone([50, 50, 70, 70], { blur })]);
    let lowest = 255;
    for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) lowest = Math.min(lowest, at(x, y)[3]);
    expect(lowest, `blur ${blur}`).toBe(255);
  }
});

it.each<[string, Partial<Zone>]>([['ellipse', { shape: 'ellipse' }], ['rounded rectangle', { radius: 20 }]])('keeps an opaque image opaque along the edge of a blurred %s, stacked too', (_, shape) => {
  const source = picture(200, 200, '#ffffff');
  for (const count of [1, 2, 4]) {
    const at = render(source, Array.from({ length: count }, () => blurZone([20, 20, 160, 120], { blur: 12, ...shape })));
    let changed = 0;
    for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) if (at(x, y).some(v => v < 254)) changed += 1;
    expect(changed, `${count} blurs`).toBe(0);
  }
});
