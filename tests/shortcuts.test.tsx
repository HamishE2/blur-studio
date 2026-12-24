import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { close, openApp, picture } from './support/app';

afterEach(close);
const blank = () => picture(400, 300, '#ffffff', [['#cc0000', 0, 0, 400, 40]]);

describe('shortcuts', () => {
  it('work after the blur slider is used', async () => {
    const app = await openApp(blank());
    await app.draw('b', [100, 100, 50, 50]);
    await app.type(app.byLabel('Blur radius in pixels'), '30'); await app.key('Enter'); // not the default, which shows when the zone is gone
    await act(async () => app.get('[role="slider"]').focus());
    await app.key('ArrowRight');
    const radius = () => app.byLabel<HTMLInputElement>('Blur radius in pixels').value;
    expect(radius()).toBe('31');
    expect(app.size()).toEqual([100, 100, 50, 50]); // the arrow moved the slider, not the zone
    expect(await app.key('z', { ctrlKey: true })).toBe(true);
    expect(radius()).toBe('30');
    expect(app.names()).toEqual(['Blur 1']);
    await app.key('Delete');
    expect(app.names()).toEqual([]);
    expect(await app.key('s', { ctrlKey: true })).toBe(true);
    expect(app.byLabel('File name')).toBeTruthy();
  });
  it('work after Enter in a number box', async () => {
    const app = await openApp(blank());
    await app.draw('b', [100, 100, 50, 50]);
    const steps = 2;
    await app.type(app.byLabel('Blur radius in pixels'), '30');
    await app.key('Enter');
    expect(app.byLabel<HTMLInputElement>('Blur radius in pixels').value).toBe('30');
    expect(await app.key('s', { ctrlKey: true })).toBe(true);
    await app.click(app.button('Cancel'));
    expect(await app.undoSteps()).toBe(steps); // the value was applied once, not twice
  });
  it('work after Enter in the colour box, even with nothing changed', async () => {
    const app = await openApp(blank());
    await app.draw('f', [100, 100, 50, 50]);
    await act(async () => app.byLabel('Fill colour hex').focus());
    await app.key('Enter');
    expect(await app.key('z', { ctrlKey: true })).toBe(true);
    expect(app.names()).toEqual([]);
  });
  it('hold Space to pan after a tool was clicked', async () => {
    const app = await openApp(blank());
    await app.click(app.byLabel('Fill'));
    expect(await app.key(' ')).toBe(true);
    await app.drag([100, 100], [180, 160]);
    expect(app.names()).toEqual([]);
  });
  it('leave Space to a button reached with Tab', async () => {
    const app = await openApp(blank());
    await app.key('Tab');
    await act(async () => app.byLabel('Fill').focus());
    expect(await app.key(' ')).toBe(false);
  });
});
