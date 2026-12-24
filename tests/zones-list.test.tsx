import { act } from 'react';
import { afterEach, expect, it } from 'vitest';
import { close, openApp, picture } from './support/app';

afterEach(close);
const blank = () => picture(400, 300, '#ffffff', [['#cc0000', 0, 0, 400, 40]]);

it('reorders zones by dragging in the list without an error', async () => {
  const app = await openApp(blank());
  await app.draw('f', [50, 100, 50, 50]);
  await app.draw('f', [150, 100, 50, 50]);
  const rows = [...document.querySelectorAll('ul[aria-label^="Zones"] li')];
  const dataTransfer = { types: ['text/plain'], files: [], setData() {}, effectAllowed: '', dropEffect: '' };
  const send = (type: string, target: Element, clientY = 0) => act(async () => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    target.dispatchEvent(event);
  });
  await send('dragstart', rows[1]);
  await send('dragover', rows[0], -1);
  await send('drop', rows[0], -1);
  await send('dragend', rows[1]);
  expect(app.names()).toEqual(['Fill 1', 'Fill 2']);
  expect(app.alert()).toBeNull();
});

it('still refuses several dropped files', async () => {
  const app = await openApp(blank());
  const event = new MouseEvent('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [new File([], 'a.png'), new File([], 'b.png')] } });
  await act(async () => { app.stage.dispatchEvent(event); });
  expect(app.alert()).toBe('Drop one image at a time.');
});
