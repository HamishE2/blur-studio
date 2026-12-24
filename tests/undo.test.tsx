import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { close, openApp, picture } from './support/app';

afterEach(close);
const blank = () => picture(400, 300, '#ffffff', [['#cc0000', 0, 0, 400, 40]]);

describe('undo after holding an arrow key', () => {
  const hold = async (app: Awaited<ReturnType<typeof openApp>>, times: number) => {
    await app.key('ArrowRight');
    for (let i = 1; i < times; i++) await app.key('ArrowRight', { repeat: true });
  };
  it('counts one hold as one step and keeps earlier changes', async () => {
    const app = await openApp(blank());
    await app.draw('f', [50, 100, 50, 50]);
    await hold(app, 120);
    expect(app.size()[0]).toBe(170);
    await hold(app, 10);
    expect(app.size()[0]).toBe(180);
    await app.key('z', { ctrlKey: true });
    expect(app.size()[0]).toBe(170);
    await app.key('z', { ctrlKey: true });
    expect(app.size()[0]).toBe(50);
    await app.key('z', { ctrlKey: true });
    expect(app.names()).toEqual([]);
  });
  it('stays one step per stretch when Shift is pressed and released during the hold', async () => {
    const app = await openApp(blank());
    await app.draw('f', [50, 100, 50, 50]);
    await hold(app, 5);
    await app.key('Shift', { shiftKey: true });
    for (let i = 0; i < 5; i++) await app.key('ArrowRight', { repeat: true, shiftKey: true });
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift' })); });
    for (let i = 0; i < 5; i++) await app.key('ArrowRight', { repeat: true });
    expect(app.size()[0]).toBe(110);
    expect(await app.undoSteps()).toBe(4);
  });
  it('still counts separate presses separately', async () => {
    const app = await openApp(blank());
    await app.draw('f', [50, 100, 50, 50]);
    for (let i = 0; i < 3; i++) await app.key('ArrowRight');
    expect(await app.undoSteps()).toBe(4);
  });
  it('counts one hold as one step in a number box and on the blur slider', async () => {
    const app = await openApp(blank());
    await app.draw('b', [50, 100, 50, 50]);
    await act(async () => app.byLabel('X').focus());
    await app.key('ArrowUp');
    for (let i = 0; i < 20; i++) await app.key('ArrowUp', { repeat: true });
    expect(app.size()[0]).toBe(71);
    await act(async () => app.get('[role="slider"]').focus());
    await hold(app, 10);
    expect(app.byLabel<HTMLInputElement>('Blur radius in pixels').value).toBe('22');
    expect(await app.undoSteps()).toBe(3);
  });
  it.each(['Ctrl+Z', 'the Undo button'])('goes back one press of the blur slider at a time with %s', async how => {
    const app = await openApp(blank());
    await app.draw('b', [50, 100, 50, 50]);
    await act(async () => app.get('[role="slider"]').focus());
    for (const key of ['ArrowRight', 'ArrowRight', 'PageUp']) await app.key(key);
    const radius = () => app.byLabel<HTMLInputElement>('Blur radius in pixels').value;
    expect(radius()).toBe('24');
    for (const value of ['14', '13', '12']) {
      if (how === 'Ctrl+Z') await app.key('z', { ctrlKey: true }); else await act(async () => app.byLabel('Undo').click());
      expect(app.names()).toEqual(['Blur 1']);
      expect(radius()).toBe(value);
    }
    // Pressing the canvas records nothing more, so Redo is still there.
    await app.drag([350, 250], [350, 250]);
    expect(app.byLabel<HTMLButtonElement>('Redo').disabled).toBe(false);
  });
  it('records a second zone moved without letting go', async () => {
    const app = await openApp(blank());
    await app.draw('f', [50, 100, 50, 50]);
    await app.draw('f', [50, 200, 50, 50]);
    await hold(app, 5);
    await app.click(app.zone('Fill 1'));
    for (let i = 0; i < 5; i++) await app.key('ArrowRight', { repeat: true });
    expect(await app.undoSteps()).toBe(4);
  });
});
