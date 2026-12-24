import { afterEach, expect, it } from 'vitest';
import type { Rect } from '@/lib/alignment-guides';
import { edgeColor } from '@/lib/sample';
import { close, openApp, picture, type Box } from './support/app';

afterEach(close);
const W = 120, H = 90, RED = '#cc0000';
/** The colour picked for a red box, covered exactly, on white. */
const pick = (...[x, y, w, h]: Box) => edgeColor(
  { data: picture(W, H, '#ffffff', [[RED, x, y, w, h]]).getContext('2d').getImageData(0, 0, W, H).data, width: W, height: H }, { x, y, w, h } satisfies Rect);

it.each<[string, Box]>([
  ['along the top', [0, 0, W, 20]], ['along the bottom', [0, 70, W, 20]],
  ['down the left', [0, 0, 20, H]], ['down the right', [100, 0, 20, H]],
  ['in the top left corner', [0, 0, 30, 20]], ['in the bottom right corner', [90, 70, 30, 20]],
  ['away from the edges', [40, 30, 30, 20]],
])('fills a banner %s with the colour around it', (_, box) => expect(pick(...box)).toBe('#ffffff'));

it('uses the image itself when the zone covers all of it', () => expect(pick(0, 0, W, H)).toBe(RED));

it('fills a covered banner at the top with the colour around it', async () => {
  const app = await openApp(picture(400, 300, '#ffffff', [[RED, 0, 0, 400, 40]]));
  await app.draw('f', [0, 0, 400, 40]);
  expect((await app.exported()).at(200, 20)).toEqual([255, 255, 255, 255]);
});
