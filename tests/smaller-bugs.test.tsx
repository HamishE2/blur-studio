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
  it.each<[string, string, [number, number, number, number]]>([
    ['one almost invisible dark pixel', 'rgba(0,0,0,0.03)', [39, 50, 1, 1]],
    ['one solid dark pixel', '#000000', [39, 50, 1, 1]],
    ['a faint shadow all round', 'rgba(0,0,0,0.03)', [30, 30, 40, 40]],
  ])('is close to white, not black, beside %s', (_, color, box) => {
    const picked = sample(picture(100, 100, null, [[color, ...box]]), 40, 40, 20, 20);
    expect(parseInt(picked.slice(1, 3), 16), picked).toBeGreaterThanOrEqual(245);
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

describe('making a moved area wider or taller (BLUR-14)', () => {
  // Every column has its own colour, so any slide of the content shows.
  const columns = () => picture(400, 300, null, Array.from({ length: 400 }, (_, x): [string, number, number, number, number] => [`rgb(${x % 256},${x >> 8},9)`, x, 0, 1, 300]));
  const at = (x: number) => [x % 256, x >> 8, 9, 255];
  const moved = async () => {
    const app = await openApp(columns());
    await app.key('G', { shiftKey: true }); // no snapping
    await app.draw('m', [350, 100, 40, 40]);
    await app.drag([370, 120], [120, 120]);
    expect(app.size()).toEqual([100, 100, 40, 40]);
    return app;
  };
  it('keeps showing the same content, and stops at the edge of the image, for a typed size', async () => {
    const app = await moved();
    await app.type(app.byLabel('Width'), '200'); await app.key('Enter');
    expect(app.size()).toEqual([100, 100, 50, 40]); // the image ends 50 px from where the area starts
    expect(await app.shown(100, 120)).toEqual(at(350));
    expect(await app.shown(149, 120)).toEqual(at(399));
    await app.type(app.byLabel('Height'), '290'); await app.key('Enter');
    expect(app.size()).toEqual([100, 100, 50, 200]);
  });
  it('does the same for a dragged handle', async () => {
    const app = await moved();
    await app.drag([140, 120], [300, 120], { target: app.get('[data-resize="e"]') });
    expect(app.size()).toEqual([100, 100, 50, 40]);
    expect(await app.shown(100, 120)).toEqual(at(350));
  });
  it('and for the left side, where the opposite edge stays put', async () => {
    const app = await openApp(columns());
    await app.key('G', { shiftKey: true });
    await app.draw('m', [10, 100, 40, 40]);
    await app.drag([30, 120], [230, 120]);
    await app.drag([210, 120], [100, 120], { target: app.get('[data-resize="w"]') });
    expect(app.size()).toEqual([200, 100, 50, 40]);
    expect(await app.shown(249, 120)).toEqual(at(49));
  });
});

it('blurs the whole image again after that zone was reshaped (BLUR-15)', async () => {
  const app = await openApp(picture(400, 300, '#ffffff', [['#000000', 0, 0, 6, 6]]));
  await app.key('v');
  await app.click(app.button('Blur whole image'));
  await app.click(app.get('aside [aria-label="Ellipse"]'));
  expect(await app.shown(3, 3)).toEqual([0, 0, 0, 255]);
  await app.key('Escape');
  await app.click(app.button('Blur whole image'));
  expect((await app.shown(3, 3))[0]).toBeGreaterThan(20);
  expect(app.names()).toEqual(['Whole image']);
});

it('leaves an outline empty when Auto is used on it and a fill together (BLUR-16)', async () => {
  const app = await openApp(picture(400, 300, '#ffffff', [['#cc0000', 60, 60, 20, 20]]));
  await app.draw('r', [40, 40, 60, 60]);
  await app.click(app.byLabel('Add outline'));
  await app.click(app.byLabel('Remove fill'));
  await app.draw('f', [200, 40, 60, 60]);
  await app.type(app.byLabel('Fill colour hex'), '00ff00'); await app.key('Enter');
  await app.key('a', { ctrlKey: true });
  await app.click(app.button('Auto'));
  expect(await app.shown(230, 70)).toEqual(WHITE);
  expect(await app.shown(70, 70)).toEqual([204, 0, 0, 255]);
  expect(app.button('Auto').getAttribute('aria-pressed')).toBe('true');
});

it.each(['b', 'f', 'm', 'r'])('adds a zone inside the crop with the plus button, tool %s (BLUR-18)', async tool => {
  const app = await openApp(blank());
  await app.key('c');
  await app.drag([300, 200], [390, 290]);
  await app.key('Enter');
  for (let i = 0; i < 7; i++) {
    await app.key('Escape');
    await app.key(tool);
    await app.click(document.querySelector<HTMLElement>('button[aria-label^="Add "].size-6')!);
    const [x, y, w, h] = app.size();
    expect(x).toBeGreaterThanOrEqual(300); expect(y).toBeGreaterThanOrEqual(200);
    expect(x + w).toBeLessThanOrEqual(390); expect(y + h).toBeLessThanOrEqual(290);
  }
});

describe('actions that change nothing (BLUR-20)', () => {
  const undone = async () => {
    const app = await openApp(blank());
    await app.draw('f', [20, 20, 50, 50]);
    await app.draw('f', [120, 20, 50, 50]);
    await undo(app);
    await app.click(app.zone('Fill 1'));
    expect(canRedo(app)).toBe(true);
    return app;
  };
  it.each<[string, (app: App) => Promise<unknown>]>([
    ['Auto on a zone that uses it', app => app.click(app.button('Auto'))],
    ['the shape it already has', app => app.click(app.get('aside [aria-label="Rectangle"]'))],
    ['a corner radius below the limit', async app => { await app.type(app.byLabel('Corner radius'), '-5'); await app.key('Enter'); }],
  ])('keep Redo and add no undo step: %s', async (_, action) => {
    const app = await undone();
    await action(app);
    expect(canRedo(app)).toBe(true);
    expect(await app.undoSteps()).toBe(1);
  });
  it('and a blur radius past the limit it is already at', async () => {
    const app = await openApp(blank());
    await app.draw('b', [20, 20, 50, 50]);
    await app.type(app.byLabel('Blur radius in pixels'), '50'); await app.key('Enter');
    await app.type(app.byLabel('Blur radius in pixels'), '99'); await app.key('Enter');
    expect(radius(app)).toBe('50');
    expect(await app.undoSteps()).toBe(2);
  });
});

describe('undo after the blur slider is dragged (BLUR-8)', () => {
  const slider = () => document.querySelector('[role="slider"]')!.closest<HTMLElement>('.touch-none')!;
  /** Drags the slider to each position in turn. jsdom has no layout, so the track is given one: 1 px per step. */
  const slide = async (app: App, stops: number[]) => {
    const el = slider();
    el.getBoundingClientRect = () => ({ left: 0, width: 49, top: 0, height: 20, right: 49, bottom: 20, x: 0, y: 0, toJSON() {} });
    const send = (type: string, value: number) => app.pointer(type, el, 0, 0, { clientX: value - 1, clientY: 0 });
    await send('pointerdown', stops[0]);
    for (const stop of stops.slice(1)) await send('pointermove', stop);
    await send('pointerup', stops.at(-1)!);
    await send('lostpointercapture', stops.at(-1)!);
  };
  it('goes back one step at a time when the slider ended where it started', async () => {
    const app = await openApp(blank());
    await app.draw('b', [20, 20, 50, 50]);
    await slide(app, [12, 30, 12]);
    expect(radius(app)).toBe('12');
    await app.click(app.byLabel('Add blur'));
    await app.click(app.byLabel('Add blur'));
    await app.drag([390, 290], [390, 290]);
    expect(app.names().length).toBe(3);
    for (const left of [2, 1, 0]) { await undo(app); expect(app.names().length).toBe(left); }
  });
  it('records a slide that ended somewhere else as one step', async () => {
    const app = await openApp(blank());
    await app.draw('b', [20, 20, 50, 50]);
    await slide(app, [12, 30, 25]);
    expect(radius(app)).toBe('25');
    await undo(app);
    expect(radius(app)).toBe('12');
  });
  it('records a slide back to the start that evened out several zones', async () => {
    const app = await openApp(blank());
    await app.draw('b', [20, 20, 50, 50]);
    await app.type(app.byLabel('Blur radius in pixels'), '40'); await app.key('Enter');
    await app.draw('b', [120, 20, 50, 50]);
    await app.type(app.byLabel('Blur radius in pixels'), '12'); await app.key('Enter');
    await app.key('a', { ctrlKey: true });
    const values = () => [...document.querySelectorAll('ul[aria-label^="Zones"] .font-mono')].map(el => el.textContent);
    expect(values()).toEqual(['12', '40']);
    await slide(app, [12, 30, 12]);
    expect(values()).toEqual(['12', '12']);
    await undo(app);
    expect(values()).toEqual(['12', '40']);
  });
});
