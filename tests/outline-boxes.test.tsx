import { afterEach, describe, expect, it } from 'vitest';
import { close, openApp, picture } from './support/app';

afterEach(close);
const RED = [204, 0, 0, 255], GREY = [217, 217, 217, 255];
const open = () => openApp(picture(400, 300, '#cc0000'));

describe('the next box after a fill was removed (BLUR-17)', () => {
  it.each([['outline added first', ['Add outline', 'Remove fill']], ['fill removed first', ['Remove fill', 'Add outline']]])('starts empty when it has an outline: %s', async (_, steps) => {
    const app = await open();
    await app.draw('r', [20, 20, 60, 60]);
    for (const step of steps) await app.click(app.byLabel(step));
    await app.draw('r', [120, 20, 60, 60]);
    expect(await app.shown(150, 50)).toEqual(RED);
    await app.draw('o', [220, 20, 60, 60]);
    expect(await app.shown(250, 50)).toEqual(RED);
  });
  it('is filled when it has no outline, so it can be seen', async () => {
    const app = await open();
    await app.draw('r', [20, 20, 60, 60]);
    await app.click(app.byLabel('Remove fill'));
    await app.draw('r', [120, 20, 60, 60]);
    expect(await app.shown(150, 50)).toEqual(GREY);
  });
  it('is filled again once the outline is taken off or a fill is added, in the same colour as before', async () => {
    const app = await open();
    await app.draw('r', [20, 20, 60, 60]);
    await app.type(app.byLabel('Fill colour hex'), '00ff00'); await app.key('Enter');
    await app.click(app.byLabel('Add outline'));
    await app.click(app.byLabel('Remove fill'));
    await app.click(app.byLabel('Remove outline'));
    await app.draw('r', [120, 20, 60, 60]);
    expect(await app.shown(150, 50)).toEqual([0, 255, 0, 255]);
    await app.click(app.byLabel('Add outline'));
    await app.click(app.byLabel('Remove fill'));
    await app.click(app.byLabel('Add fill'));
    await app.draw('r', [220, 20, 60, 60]);
    expect(await app.shown(250, 50)).toEqual([0, 255, 0, 255]);
  });
  it('leaves Fill zones filled', async () => {
    const app = await open();
    await app.draw('r', [20, 20, 60, 60]);
    await app.click(app.byLabel('Add outline'));
    await app.type(app.byLabel('Outline colour hex'), '0000ff'); await app.key('Enter');
    await app.click(app.byLabel('Remove fill'));
    await app.draw('f', [15, 15, 70, 70]);
    expect(await app.shown(20, 50)).toEqual(RED); // over the blue outline
  });
});
