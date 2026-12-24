import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { edgeColor } from '@/lib/sample';
import { close, openApp, picture } from './support/app';

afterEach(close);
const WHITE = [255, 255, 255, 255];
const blank = () => picture(400, 300, '#ffffff');
type App = Awaited<ReturnType<typeof openApp>>;
const undo = (app: App) => app.key('z', { ctrlKey: true });
const canRedo = (app: App) => !app.byLabel<HTMLButtonElement>('Redo').disabled;
const radius = (app: App) => app.byLabel<HTMLInputElement>('Blur radius in pixels').value;

describe('automatic fill on images with transparency (BLUR-7)', () => {
  const sample = (source: ReturnType<typeof picture>, x: number, y: number, w: number, h: number) => edgeColor(
    { data: source.getContext('2d').getImageData(0, 0, source.width, source.height).data, width: source.width, height: source.height }, { x, y, w, h });
  it('is white, not black, with nothing visible around the zone, and hides everything', async () => {
    const app = await openApp(picture(400, 300, null, [['#cc0000', 120, 120, 40, 20]]));
    await app.draw('f', [100, 100, 80, 60]);
    const image = await app.exported();
    for (let y = 100; y < 160; y++) for (let x = 100; x < 180; x++) expect(image.at(x, y)).toEqual(WHITE);
    expect(image.at(50, 50)).toEqual([0, 0, 0, 0]);
  });
  it('goes by the visible pixels where only some of the surroundings are see-through', () => {
    const source = picture(100, 100, null, [['#3366cc', 0, 0, 45, 100], ['#cc0000', 40, 40, 20, 20]]);
    expect(sample(source, 40, 40, 20, 20)).toBe('#3366cc');
  });
  it('still matches real black', () => expect(sample(picture(100, 100, '#000000'), 40, 40, 20, 20)).toBe('#000000'));
});

it.each(['C++ code', 'a (b', '[x', 'cost $5?'])('duplicates a zone called %s (BLUR-10)', async name => {
  const app = await openApp(blank());
  await app.draw('f', [20, 20, 50, 50]);
  await app.key('F2');
  await app.type(app.byLabel('Zone name'), name);
  await app.key('Enter');
  await app.key('d', { ctrlKey: true });
  await app.key('d', { ctrlKey: true });
  expect(app.names()).toEqual([`${name} 2`, `${name} 1`, name]);
});

it('keeps the last movement of a fast crop (BLUR-9)', async () => {
  const app = await openApp(blank());
  await app.key('c');
  const send = (type: string, x: number, y: number) => app.stage.dispatchEvent(new PointerEvent(type,
    { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, button: 0, clientX: 300 + x, clientY: 250 + y }));
  await app.pointer('pointerdown', app.stage, 50, 50);
  await app.pointer('pointermove', app.stage, 150, 150);
  // The button comes up before the screen has caught up with the last move.
  await act(async () => { send('pointermove', 250, 200); send('pointerup', 250, 200); });
  expect(['X', 'Y', 'width', 'height'].map(f => app.byLabel<HTMLInputElement>(`Crop ${f}`).value)).toEqual(['50', '50', '200', '150']);
  const image = await app.exported();
  expect([image.width, image.height]).toEqual([200, 150]);
});
