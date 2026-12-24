import { afterEach, describe, expect, it } from 'vitest';
import { close, openApp, picture } from './support/app';

afterEach(close);
const blank = () => picture(400, 300, '#ffffff', [['#cc0000', 0, 0, 400, 40]]);

describe('values typed without pressing Enter', () => {
  it('keeps a typed size when the canvas is clicked', async () => {
    const app = await openApp(blank());
    await app.draw('f', [100, 100, 50, 50]);
    await app.type(app.byLabel('Width'), '180');
    await app.drag([110, 110], [110, 110]);
    expect(app.size()).toEqual([100, 100, 180, 50]);
    expect(await app.undoSteps()).toBe(2);
  });
  it('keeps it when an empty part of the canvas is clicked', async () => {
    const app = await openApp(picture(400, 300, '#ffffff', [['#cc0000', 100, 100, 180, 50]]));
    await app.draw('f', [100, 100, 50, 50]);
    await app.key('v');
    await app.type(app.byLabel('Width'), '180');
    await app.drag([350, 250], [350, 250]);
    expect((await app.exported()).at(270, 125)).toEqual([255, 255, 255, 255]);
  });
  it('keeps it when a new zone is drawn straight away', async () => {
    const app = await openApp(blank());
    await app.draw('f', [100, 100, 50, 50]);
    await app.type(app.byLabel('Width'), '180');
    await app.drag([20, 200], [60, 240]);
    expect(app.names()).toEqual(['Fill 2', 'Fill 1']);
    await app.click(app.zone('Fill 1'));
    expect(app.size()).toEqual([100, 100, 180, 50]);
  });
  it('keeps a typed colour', async () => {
    const app = await openApp(blank());
    await app.draw('f', [100, 100, 50, 50]);
    await app.type(app.byLabel('Fill colour hex'), '00ff00');
    await app.drag([110, 110], [110, 110]);
    expect(await app.shown(125, 125)).toEqual([0, 255, 0, 255]);
  });
  it('keeps a typed blur radius', async () => {
    const app = await openApp(blank());
    await app.draw('b', [100, 100, 50, 50]);
    await app.type(app.byLabel('Blur radius in pixels'), '33');
    await app.drag([110, 110], [110, 110]);
    expect(app.byLabel<HTMLInputElement>('Blur radius in pixels').value).toBe('33');
  });
  it('keeps a typed corner radius', async () => {
    const app = await openApp(blank());
    await app.draw('f', [100, 100, 50, 50]);
    await app.type(app.byLabel('Corner radius'), '9');
    await app.drag([110, 110], [110, 110]);
    expect(app.byLabel<HTMLInputElement>('Corner radius').value).toBe('9');
  });
  it('keeps a typed crop size', async () => {
    const app = await openApp(blank());
    await app.key('c');
    await app.type(app.byLabel('Crop width'), '200');
    await app.drag([50, 50], [50, 50]);
    expect(app.byLabel<HTMLInputElement>('Crop width').value).toBe('200');
  });
  it('keeps a typed size when the blur slider is pressed', async () => {
    const app = await openApp(blank());
    await app.draw('b', [100, 100, 50, 50]);
    await app.type(app.byLabel('Width'), '180');
    await app.pointer('pointerdown', app.get('[role="slider"]').closest('.touch-none')!, 0, 0);
    await app.pointer('pointerup', app.get('[role="slider"]').closest('.touch-none')!, 0, 0);
    expect(app.size()).toEqual([100, 100, 180, 50]);
  });
});
