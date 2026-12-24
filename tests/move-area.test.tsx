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

/** Dark strokes with soft edges on white, like a word of `height` px letters starting at (x, y). */
const writing = (x: number, y: number, height: number, letters: number) => picture(400, 300, '#ffffff', Array.from({ length: letters }, (_, i): [string, ...Box][] => [
  ['#b0b0b0', x + i * 6, y, 3, height], ['#202020', x + i * 6 + 1, y, 1, height],
]).flat());
/** How many pixels of the export are darker than any background here. */
const dark = async (app: App) => {
  const { data } = await app.exported();
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] < 80 && data[i + 1] < 80) n += 1;
  return n;
};

describe('the warning for content hidden in other ways', () => {
  /** Moves the hidden thing down and covers it there, leaving the moved area selected. */
  const movedAndCovered = async () => {
    const app = await open();
    await app.draw('m', [90, 90, 60, 40]);
    await app.drag([120, 110], [120, 210]);
    await app.draw('f', [80, 180, 80, 60]);
    await app.click(app.zone('Moved area 1'));
    expect(await leaked(app)).toBe(0);
    return app;
  };
  it('comes when a covered moved area gets smaller, which puts the rest back where it was', async () => {
    const app = await movedAndCovered();
    await app.type(app.byLabel('Width'), '10'); await app.key('Enter');
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(app.size()).toEqual([90, 190, 60, 40]);
    await app.drag([150, 210], [100, 210], { target: app.get('[data-resize="e"]'), onMove: async () => { expect(await app.shown(120, 110)).toEqual(WHITE); } });
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(await leaked(app)).toBe(0);
  });
  it('comes when a covered moved area is deleted, and keeps it selected on Cancel', async () => {
    const app = await movedAndCovered();
    await app.key('Delete');
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(app.names()).toEqual(['Fill 1', 'Moved area 1']);
    expect(app.size()).toEqual([90, 190, 60, 40]);
    await app.key('Delete');
    await answer(app, 'Show it');
    expect(app.names()).toEqual(['Fill 1']);
    expect(await app.shown(120, 110)).toEqual(SECRET);
  });
  it('stays away when the area is in view, or its cover is deleted with it', async () => {
    const app = await open();
    await app.draw('m', [90, 90, 60, 40]);
    await app.drag([120, 110], [120, 210]);
    await app.type(app.byLabel('Width'), '10'); await app.key('Enter');
    expect(app.warning()).toBeNull();
    await app.key('Delete');
    expect(app.warning()).toBeNull();
    await close();
    const both = await movedAndCovered();
    await both.key('a', { ctrlKey: true });
    await both.key('Delete');
    expect(both.warning()).toBeNull();
    expect(both.names()).toEqual([]);
  });

  const outlined = async (app: App, box: Box, width: string) => {
    await app.draw('r', box);
    await app.click(app.byLabel('Add outline'));
    await app.click(app.byLabel('Remove fill'));
    await app.type(app.byLabel('Outline colour hex'), '00cc88'); await app.key('Enter');
    await app.type(app.byLabel('Outline width'), width); await app.key('Enter');
  };
  it('comes for a wide outline that covers something', async () => {
    const app = await open();
    await outlined(app, COVER, '40');
    expect(await leaked(app)).toBe(0);
    await app.draw('m', [80, 80, 80, 60]);
    expect(app.warning()).not.toBeNull();
  });
  it.each(['Rectangle', 'Ellipse'])('comes for a photo under a box that its own outline fills, shape %s', async shape => {
    // Soft colours that run on into view on every side, so nothing under the box stands out by itself.
    const photo = picture(400, 300, null), ctx = photo.getContext('2d'), sky = ctx.createLinearGradient(0, 0, 400, 300);
    sky.addColorStop(0, '#203050'); sky.addColorStop(.5, '#c08060'); sky.addColorStop(1, '#204030');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, 400, 300);
    const app = await openApp(photo);
    await app.key('G', { shiftKey: true });
    await outlined(app, [150, 100, 100, 60], '30');
    if (shape === 'Ellipse') await app.click(app.get('aside [aria-label="Ellipse"]'));
    expect(await app.shown(200, 130)).toEqual([0, 204, 136, 255]); // solid to the middle
    await app.draw('m', [140, 90, 120, 80]);
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(await app.shown(200, 130)).toEqual([0, 204, 136, 255]);
  });
  it.each([3, 5, 7])('comes for a %s px outline that covers small text', async width => {
    const app = await openApp(writing(100, 100, width, 3));
    await app.key('G', { shiftKey: true });
    await outlined(app, [90, 100, 120, 60], String(width));
    expect(await dark(app)).toBe(0);
    await app.draw('m', [80, 90, 80, 30]);
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(await dark(app)).toBe(0);
  });
  it.each(['2', '5', '12', '20'])('stays away for a %s px frame round text that is in view', async width => {
    const app = await openApp(writing(100, 100, 9, 5));
    await app.key('G', { shiftKey: true });
    await outlined(app, [70, 70, 160, 70], width);
    await app.draw('m', [60, 60, 180, 90]);
    expect(app.warning()).toBeNull();
  });
  it('stays away for a frame across something that goes on next to it', async () => {
    // A frame over the edge of a panel, a rule and tall letters.
    const source = picture(400, 300, '#ffffff', [['#dde6f0', 150, 0, 250, 300], ['#888888', 130, 104, 270, 1], ['#000000', 110, 85, 3, 40], ['#000000', 120, 85, 3, 40]]);
    const app = await openApp(source);
    await app.key('G', { shiftKey: true });
    await outlined(app, [60, 100, 200, 80], '8');
    await app.draw('m', [50, 80, 220, 110]);
    expect(app.warning()).toBeNull();
  });
  it('stays away when a frame and its covered text move together', async () => {
    const app = await openApp(writing(100, 100, 5, 3));
    await app.key('G', { shiftKey: true });
    await app.draw('m', [80, 90, 140, 80]);
    await outlined(app, [90, 100, 120, 60], '5');
    await app.key('a', { ctrlKey: true });
    await app.key('ArrowDown', { shiftKey: true });
    expect(app.warning()).toBeNull();
    // Taken out from under it, it does come.
    await app.click(app.zone('Moved area 1'));
    await app.key('ArrowDown', { shiftKey: true });
    expect(app.warning()).not.toBeNull();
  });
  it('comes under a light blur, which hides nothing', async () => {
    const app = await open();
    await app.draw('m', [90, 130, 60, 40]);
    await app.drag([120, 150], [120, 220]);
    await app.draw('f', COVER);
    await app.key('Escape'); await app.key('b');
    await app.click(app.button('Blur whole image'));
    await app.type(app.byLabel('Blur radius in pixels'), '1'); await app.key('Enter');
    expect(await leaked(app)).toBe(0);
    await app.key('v');
    await app.click(app.zone('Moved area 1'));
    await app.drag([120, 200], [120, 165], { target: app.get('[data-resize="n"]') });
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(await leaked(app)).toBe(0);
  });
  it('comes when a move makes something less blurred, not when it stays as blurred', async () => {
    const app = await open();
    await app.draw('m', [95, 95, 50, 30]);
    await app.key('Escape'); await app.key('b');
    await app.click(app.button('Blur whole image'));
    await app.type(app.byLabel('Blur radius in pixels'), '30'); await app.key('Enter');
    await app.click(app.zone('Moved area 1'));
    await app.type(app.byLabel('Y'), '200'); await app.key('Enter');
    expect(app.warning()).toBeNull();
    await app.click(app.byLabel('Bring to front'));
    expect(app.warning()).not.toBeNull();
  });
  it('comes when something covered goes under a see-through moved area', async () => {
    const app = await openApp(picture(400, 300, null, [['#cc0000', 100, 100, 40, 20]]));
    await app.draw('m', [95, 95, 50, 30]);
    await app.draw('f', COVER);
    await app.draw('m', [250, 200, 80, 60]);
    await app.click(app.zone('Moved area 1')); // a drawing tool drags the selected zone
    await app.drag([120, 110], [290, 230], { onMove: async () => { expect((await app.shown(290, 230))[0]).not.toBe(204); } });
    expect(app.warning()).not.toBeNull();
    await answer(app, 'Cancel');
    expect(await leaked(app)).toBe(0);
  });
  it('stays away on a see-through image when nothing was under the cover', async () => {
    const app = await openApp(picture(400, 300, null, [['#cc0000', 100, 100, 40, 20]]));
    await app.draw('f', [250, 200, 60, 40]);
    await app.draw('m', [240, 190, 80, 60]);
    expect(app.warning()).toBeNull();
  });
});

describe('the warning for content that was cropped out', () => {
  /** Keeps (160, 60) to (380, 280), which leaves the hidden thing at (100, 100) out. */
  const cropped = async () => {
    const app = await open();
    await app.key('G', { shiftKey: true }); // no snapping
    await app.key('c');
    await app.drag([160, 60], [380, 280]);
    await app.key('Enter');
    expect(await leaked(app)).toBe(0);
    return app;
  };
  const asksAboutCrop = (app: App) => {
    expect(app.warning()?.textContent).toContain('Show cropped-out content?');
    expect(app.warning()?.textContent).toContain('something you’ve cropped out');
    expect(app.warning()?.textContent).not.toContain('hidden');
  };
  /** Draws a moved area from inside the crop out over the edge. That alone brings nothing back. */
  const drawnPastTheEdge = async () => {
    const app = await cropped();
    await app.draw('m', [180, 130, -90, -40]);
    expect(app.size()).toEqual([90, 90, 90, 40]);
    expect(app.warning()).toBeNull();
    expect(await leaked(app)).toBe(0);
    return app;
  };
  it('comes when an area drawn past the edge is dragged in, before it is shown', async () => {
    const app = await drawnPastTheEdge();
    await app.drag([170, 110], [340, 210], { onMove: async () => { expect(await app.shown(280, 210)).toEqual(WHITE); } });
    asksAboutCrop(app);
    await answer(app, 'Cancel');
    expect(app.size()).toEqual([90, 90, 90, 40]);
    expect(await leaked(app)).toBe(0);
    await app.drag([170, 110], [340, 210]);
    await answer(app, 'Show it');
    expect(await leaked(app)).toBe(800);
    // In view now, so moving it on doesn't ask again.
    await app.drag([280, 210], [280, 150]);
    expect(app.warning()).toBeNull();
  });
  it('comes for a typed position, arrow keys and a duplicate', async () => {
    const app = await drawnPastTheEdge();
    await app.type(app.byLabel('X'), '250'); await app.key('Enter');
    asksAboutCrop(app);
    await answer(app, 'Cancel');
    for (const press of [() => app.key('ArrowRight', { shiftKey: true }), () => app.key('d', { ctrlKey: true })]) {
      await press();
      asksAboutCrop(app);
      await answer(app, 'Cancel');
      expect(app.names()).toEqual(['Moved area 1']);
    }
    expect(await leaked(app)).toBe(0);
  });
  it('comes when an area already moved in is resized to take in more', async () => {
    const app = await cropped();
    await app.draw('m', [165, 90, 40, 40]);
    await app.drag([185, 110], [345, 210]);
    expect(app.warning()).toBeNull();
    await app.drag([325, 210], [240, 210], { target: app.get('[data-resize="w"]'), onMove: async () => { expect(await app.shown(280, 210)).toEqual(WHITE); } });
    asksAboutCrop(app);
    await answer(app, 'Cancel');
    expect(app.size()).toEqual([325, 190, 40, 40]);
    expect(await leaked(app)).toBe(0);
    await app.type(app.byLabel('X'), '300'); await app.key('Enter');
    expect(app.warning()).toBeNull();
  });
  it('comes when deleting a moved area puts back what was moved out of the crop', async () => {
    const app = await cropped();
    await app.draw('m', [245, 95, 50, 30]);
    await app.type(app.byLabel('X'), '20'); await app.key('Enter');
    expect(app.warning()).toBeNull();
    await app.key('Delete');
    asksAboutCrop(app);
  });
  it('stays away for areas that stay inside the crop, and once there is no crop', async () => {
    const app = await cropped();
    await app.draw('m', [240, 90, 60, 40]);
    await app.drag([270, 110], [270, 210]);
    expect(app.warning()).toBeNull();
    await app.key('c');
    await app.click(app.button('Reset'));
    await app.key('Escape');
    await app.draw('m', [90, 90, 60, 40]);
    await app.drag([120, 110], [320, 250]);
    expect(app.warning()).toBeNull();
  });
  it('says hidden, not cropped out, when it was covered as well', async () => {
    const app = await open();
    await app.draw('f', COVER);
    await app.key('c');
    await app.drag([155, 60], [380, 280]);
    await app.key('Enter');
    await app.draw('m', [180, 130, -90, -40]);
    expect(app.warning()?.textContent).toContain('Show hidden content?');
  });
});
