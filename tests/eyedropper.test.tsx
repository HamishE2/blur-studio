import { afterEach, describe, expect, it } from 'vitest';
import { close, openApp, picture } from './support/app';

afterEach(close);
type App = Awaited<ReturnType<typeof openApp>>;
/** White, with a red secret at (100, 100). */
const open = () => openApp(picture(400, 300, '#ffffff', [['#cc0000', 100, 100, 40, 20]]));
const toHex = (p: number[]) => '#' + p.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
const tag = () => document.querySelector('[role="region"] > .font-mono')?.textContent;
/** Draws a Fill zone at the bottom, then picks its colour at (x, y). Returns the colour shown at the pointer and the one picked. */
const pick = async (app: App, x: number, y: number) => {
  await app.draw('f', [300, 240, 50, 40]);
  await app.key('i');
  await app.pointer('pointermove', app.stage, x, y);
  const hovered = tag();
  await app.drag([x, y], [x, y]);
  return [hovered, toHex(await app.shown(325, 260))];
};

describe('the eyedropper takes the colour on screen (BLUR-19)', () => {
  it('from a shape', async () => {
    const app = await open();
    await app.draw('r', [200, 50, 60, 60]);
    expect(await pick(app, 230, 80)).toEqual(['#d9d9d9', '#d9d9d9']);
  });
  it('from a fill, never from what it hides', async () => {
    const app = await open();
    await app.draw('f', [90, 90, 60, 40]);
    await app.type(app.byLabel('Fill colour hex'), '00aa00'); await app.key('Enter');
    expect(await pick(app, 120, 110)).toEqual(['#00aa00', '#00aa00']);
  });
  it('from a blur, never from what it hides', async () => {
    const app = await open();
    await app.type(app.byLabel('Blur radius in pixels'), '50'); await app.key('Enter');
    await app.draw('b', [60, 60, 120, 100]);
    const shown = toHex(await app.shown(120, 110));
    expect(shown).not.toBe('#cc0000');
    expect(await pick(app, 120, 110)).toEqual([shown, shown]);
  });
  it('from a moved area and the gap it left', async () => {
    const app = await open();
    await app.draw('m', [90, 90, 60, 40]);
    await app.drag([120, 110], [120, 210]);
    expect(await pick(app, 120, 210)).toEqual(['#cc0000', '#cc0000']);
    expect(await pick(app, 120, 110)).toEqual(['#ffffff', '#ffffff']);
  });
  it('from a cover whose size was typed just before the click', async () => {
    const app = await open();
    await app.draw('f', [20, 90, 60, 40]);
    await app.key('i');
    await app.type(app.byLabel('Width'), '140');
    await app.drag([120, 110], [120, 110]);
    expect(toHex(await app.shown(50, 110))).toBe('#ffffff');
  });
  it('from the plain image as before', async () => {
    const app = await open();
    expect(await pick(app, 120, 110)).toEqual(['#cc0000', '#cc0000']);
  });
  it('as white where the image is see-through', async () => {
    const app = await openApp(picture(400, 300, null, [['#cc0000', 100, 100, 40, 20]]));
    expect(await pick(app, 20, 20)).toEqual(['#ffffff', '#ffffff']);
  });
});
