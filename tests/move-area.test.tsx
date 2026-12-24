import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { close, openApp, picture, type Box } from './support/app';

afterEach(close);
const SECRET = [204, 0, 0, 255], WHITE = [255, 255, 255, 255];
/** White, with something to hide at (100, 100) and something harmless at (250, 100). */
const open = () => openApp(picture(400, 300, '#ffffff', [['#cc0000', 100, 100, 40, 20], ['#0000cc', 250, 100, 40, 20]]));
const COVER: Box = [90, 90, 60, 40];
type App = Awaited<ReturnType<typeof open>>;
const answer = (app: App, text: 'Cancel' | 'Show it') => app.click(app.button(text));
/** Every pixel of the export that still has the hidden colour. */
const leaked = async (app: App) => {
  const { data } = await app.exported();
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] > data[i + 1] + 60 && data[i] > data[i + 2] + 60) n += 1;
  return n;
};

describe.each(['f', 'b', 'r'])('Move area over something hidden with %s', cover => {
  it('asks before it is drawn, and Cancel leaves everything as it was', async () => {
    const app = await open();
    await app.key(cover);
    if (cover === 'b') { await app.type(app.byLabel('Blur radius in pixels'), '50'); await app.key('Enter'); }
    await app.draw(cover, COVER);
    const before = await app.shown(120, 110), names = app.names();
    await app.draw('m', [80, 80, 80, 60]);
    expect(app.warning()).not.toBeNull();
    expect(await app.shown(120, 110)).toEqual(before);
    await answer(app, 'Cancel');
    expect(app.warning()).toBeNull();
    expect(app.names()).toEqual(names);
    expect(await app.shown(120, 110)).toEqual(before);
  });
  it('shows it after a yes, as one undo step', async () => {
    const app = await open();
    await app.draw(cover, COVER);
    await app.draw('m', [80, 80, 80, 60]);
    await answer(app, 'Show it');
    expect(app.names()[0]).toBe('Moved area 1');
    expect(app.size()).toEqual([80, 80, 80, 60]);
    expect(await app.shown(120, 110)).toEqual(SECRET);
    // Already shown, so moving it on doesn't ask again.
    await app.drag([85, 85], [85, 185]);
    expect(app.warning()).toBeNull();
    expect(await app.undoSteps()).toBe(3);
  });
});

describe('the warning', () => {
  it('stays away when nothing hidden is involved', async () => {
    const app = await open();
    await app.draw('f', COVER);
    await app.draw('m', [240, 90, 60, 40]);
    await app.drag([245, 95], [245, 195]);
    expect(app.warning()).toBeNull();
    // An area next to the first one, over the gap it left: what was there is still in view.
    await app.draw('m', [230, 80, 80, 40]);
    expect(app.warning()).toBeNull();
  });
  it('stays away for an outline without a fill', async () => {
    const app = await open();
    await app.draw('r', COVER);
    await app.click(app.byLabel('Add outline'));
    await app.click(app.byLabel('Remove fill'));
    await app.draw('m', [80, 80, 80, 60]);
    expect(app.warning()).toBeNull();
  });
  it('ignores the corners an ellipse leaves uncovered', async () => {
    const app = await open();
    await app.draw('o', [90, 90, 100, 100]);
    await app.draw('m', [60, 60, 40, 40]);
    expect(app.warning()).toBeNull();
    await app.draw('m', [60, 150, 60, 50]);
    expect(app.warning()).not.toBeNull();
  });
  it('comes when a resize reaches something hidden, before it is shown', async () => {
    const app = await open();
    await app.draw('f', COVER);
    await app.draw('m', [20, 80, 40, 60]);
    await app.drag([60, 110], [170, 110], {
      target: app.get('[data-resize="e"]'),
      onMove: async () => {
        expect(await app.shown(120, 110)).toEqual(WHITE);
        expect(app.warning()).toBeNull();
      },
    });
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(app.size()).toEqual([20, 80, 40, 60]);
    expect(await leaked(app)).toBe(0);
  });
  it('comes for a typed size, with Enter or by clicking the canvas', async () => {
    const app = await open();
    await app.draw('f', COVER);
    await app.draw('m', [20, 80, 40, 60]);
    await app.type(app.byLabel('Width'), '140');
    await app.key('Enter');
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    await app.type(app.byLabel('Width'), '140');
    await app.drag([350, 250], [380, 280]);
    expect(app.warning()).not.toBeNull();
    expect(app.names()).toEqual(['Moved area 1', 'Fill 1']);
    await answer(app, 'Show it');
    expect(app.size()).toEqual([20, 80, 140, 60]);
  });
  it('comes when an area hidden after it was made is dragged out from under its cover', async () => {
    const app = await open();
    await app.draw('m', [95, 95, 50, 30]);
    await app.draw('f', COVER);
    expect(app.warning()).toBeNull();
    await app.click(app.zone('Moved area 1'));
    await app.drag([120, 110], [120, 210], { onMove: async () => { expect(await app.shown(120, 210)).toEqual(WHITE); } });
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(app.size()).toEqual([95, 95, 50, 30]);
    expect(await leaked(app)).toBe(0);
  });
  it('comes for arrow keys, a typed position, a duplicate and a change of order', async () => {
    const app = await open();
    await app.draw('m', [95, 95, 50, 30]);
    await app.draw('f', COVER);
    await app.click(app.zone('Moved area 1'));
    const steps: (() => Promise<unknown>)[] = [
      () => app.key('ArrowDown', { shiftKey: true }),
      async () => { await app.type(app.byLabel('Y'), '200'); await app.key('Enter'); },
      () => app.key('d', { ctrlKey: true }),
      () => app.key(']', { ctrlKey: true }),
      () => app.click(app.byLabel('Bring to front')),
    ];
    for (const step of steps) {
      await step();
      expect(app.warning()).not.toBeNull();
      await answer(app, 'Cancel');
      expect(app.names()).toEqual(['Fill 1', 'Moved area 1']);
    }
    expect(await leaked(app)).toBe(0);
  });
  it('keeps a copy made in the middle of a drag clean', async () => {
    const copies: Promise<Blob>[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async ([item]: { png: Promise<Blob> }[]) => { copies.push(item.png); await item.png; } } });
    globalThis.ClipboardItem = class { png; constructor(data: Record<string, Promise<Blob>>) { this.png = data['image/png']; } } as unknown as typeof ClipboardItem;
    const app = await open();
    await app.draw('f', COVER);
    await app.draw('m', [20, 80, 40, 60]);
    await app.drag([60, 110], [170, 110], { target: app.get('[data-resize="e"]'), onMove: async () => { await app.key('c', { ctrlKey: true, shiftKey: true }); await app.settle(); } });
    expect(copies.length).toBe(1);
    const image = await loadImage(new Uint8Array(await (await copies[0]).arrayBuffer()));
    const ctx = createCanvas(400, 300).getContext('2d');
    ctx.drawImage(image, 0, 0);
    expect([...ctx.getImageData(120, 110, 1, 1).data]).toEqual(WHITE);
  });
  it('comes when an ellipse becomes a rectangle that reaches something hidden', async () => {
    const app = await open();
    await app.draw('f', COVER);
    await app.draw('m', [20, 20, 80, 80]);
    await answer(app, 'Cancel');
    await app.draw('m', [20, 20, 60, 60]);
    await app.click(app.get('aside [aria-label="Ellipse"]'));
    await app.type(app.byLabel('Width'), '75'); await app.key('Enter');
    await app.type(app.byLabel('Height'), '75'); await app.key('Enter');
    expect(app.warning()).toBeNull();
    await app.click(app.get('aside [aria-label="Rectangle"]'));
    expect(app.warning()).not.toBeNull();
  });
  it('comes for the plus button', async () => {
    const app = await open();
    await app.draw('f', [135, 100, 20, 15]);
    await app.key('Escape'); // nothing selected
    await app.click(app.byLabel('Move area'));
    await app.click(app.byLabel('Add moved area'));
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Show it');
    expect(app.names()[0]).toBe('Moved area 1');
  });
  it('stays away when an area and its cover move together', async () => {
    const app = await open();
    await app.draw('m', [95, 95, 50, 30]);
    await app.draw('f', COVER);
    await app.key('a', { ctrlKey: true });
    await app.key('ArrowDown', { shiftKey: true });
    expect(app.warning()).toBeNull();
    expect(await leaked(app)).toBe(0);
  });
  it('stays away when a cover is deleted or undone, which shows it on purpose', async () => {
    const app = await open();
    await app.draw('m', [95, 95, 50, 30]);
    await app.draw('f', COVER);
    await app.key('Delete');
    expect(app.warning()).toBeNull();
    expect(await app.shown(120, 110)).toEqual(SECRET);
  });
  it('comes for a patch moved over something to hide it', async () => {
    const app = await open();
    await app.draw('m', [90, 200, 60, 40]);
    await app.drag([120, 220], [120, 110]);
    expect(await leaked(app)).toBe(0);
    await app.draw('m', [85, 85, 80, 60]);
    expect(app.warning()).not.toBeNull();
  });
  it('blocks shortcuts while it is open', async () => {
    const app = await open();
    await app.draw('f', COVER);
    await app.draw('m', [80, 80, 80, 60]);
    await app.key('s', { ctrlKey: true });
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(app.warning()).toBeNull();
    expect(app.names()).toEqual(['Fill 1']);
  });
});
