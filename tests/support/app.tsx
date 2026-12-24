import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { HomePage } from '@/pages/home';
import { blobs, loadNext, surface } from './canvas';

export type Box = [x: number, y: number, w: number, h: number];
export type Pixel = [r: number, g: number, b: number, a: number];

/** A synthetic picture: a flat background (or none) with coloured boxes on it. */
export function picture(w: number, h: number, background: string | null, boxes: [string, ...Box][] = []): Canvas {
  const canvas = createCanvas(w, h), ctx = canvas.getContext('2d');
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, w, h); }
  for (const [color, ...box] of boxes) { ctx.fillStyle = color; ctx.fillRect(...box); }
  return canvas;
}

let root: Root | null = null;
export async function close() { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ''; }

/** Opens the editor on `source` and returns ways to use it like a person would. */
export async function openApp(source: Canvas) {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<HomePage />));

  const get = <T extends HTMLElement = HTMLElement>(selector: string) => {
    const el = document.querySelector<T>(selector);
    if (!el) throw new Error(`Nothing matches ${selector}`);
    return el;
  };
  const settle = () => act(async () => { await new Promise(done => setTimeout(done, 40)); });
  const file = get<HTMLInputElement>('input[type="file"]');
  Object.defineProperty(file, 'files', { value: [new File(['x'], 'sample.png', { type: 'image/png' })] });
  loadNext(source);
  await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle();

  const stage = get('[role="region"]');
  // Where the image is on screen. It moves when a crop is set, and stays the same during a press.
  let left = 0, top = 0;
  const focusable = (el: Element | null) => el?.closest<HTMLElement>('button, input, [tabindex]') ?? null;
  const pointer = async (type: string, target: Element, x: number, y: number, init: PointerEventInit = {}) => {
    if (type === 'pointerdown') { const sheet = stage.querySelector<HTMLElement>('.checker')!; left = parseFloat(sheet.style.left); top = parseFloat(sheet.style.top); }
    await act(async () => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, button: 0, clientX: left + x, clientY: top + y, ...init }));
    });
  };

  const app = {
    get, stage, settle, pointer,
    byLabel: <T extends HTMLElement = HTMLElement>(label: string) => get<T>(`[aria-label="${label}"]`),
    button: (text: string) => {
      const el = [...document.querySelectorAll('button')].find(b => b.textContent === text);
      if (!el) throw new Error(`No button called ${text}`);
      return el;
    },
    /** A zone's row in the Zones list. */
    zone: (name: string) => {
      const el = [...document.querySelectorAll('.truncate')].find(row => row.textContent === name)?.closest('button');
      if (!el) throw new Error(`No zone called ${name}`);
      return el;
    },
    /** A mouse click: press, focus moves, release, click. */
    click: async (el: HTMLElement) => {
      await pointer('pointerdown', el, 0, 0);
      await act(async () => { const to = focusable(el); if (to) to.focus(); else (document.activeElement as HTMLElement | null)?.blur(); });
      await pointer('pointerup', el, 0, 0);
      await act(async () => el.click());
    },
    /** A key press on whatever has focus. Returns whether the app handled it. */
    key: async (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : key, bubbles: true, cancelable: true, ...init });
      await act(async () => { (document.activeElement ?? document.body).dispatchEvent(event); });
      return event.defaultPrevented;
    },
    type: async (el: HTMLInputElement, text: string) => {
      await act(async () => {
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
    /** Drags on the image, in image pixels. `onMove` runs before the button is released. */
    drag: async (from: [number, number], to: [number, number], options: { target?: Element; onMove?: () => Promise<void> } & PointerEventInit = {}) => {
      const { target = stage, onMove, ...init } = options;
      await pointer('pointerdown', target, ...from, init);
      await pointer('pointermove', stage, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, init);
      await pointer('pointermove', stage, ...to, init);
      await onMove?.();
      await pointer('pointerup', stage, ...to, init);
    },
    draw: async (toolKey: string, [x, y, w, h]: Box) => {
      await app.key('Escape');
      await app.key(toolKey);
      await app.drag([x, y], [x + w, y + h]);
    },
    names: () => [...document.querySelectorAll('ul[aria-label^="Zones"] li button[aria-pressed]')].map(b => b.querySelector('.truncate')!.textContent),
    /** Position panel values of the selected zone. */
    size: () => ['X', 'Y', 'Width', 'Height'].map(label => Number(app.byLabel<HTMLInputElement>(label).value)),
    warning: () => [...document.querySelectorAll('[role="dialog"]')].find(d => d.textContent?.includes('brings back')) ?? null,
    alert: () => document.querySelector('[role="alert"]')?.textContent ?? null,
    undoSteps: async () => {
      let steps = 0;
      while (!app.byLabel<HTMLButtonElement>('Undo').disabled && steps < 200) { await act(async () => app.byLabel('Undo').click()); steps += 1; }
      return steps;
    },
    /** A pixel on screen. */
    shown: async (x: number, y: number): Promise<Pixel> => {
      await settle();
      return [...surface(get<HTMLCanvasElement>('canvas')).getContext('2d').getImageData(x, y, 1, 1).data] as Pixel;
    },
    /** Exports through the dialog and returns the PNG's pixels. */
    exported: async () => {
      await act(async () => app.button('Export PNG').click());
      const before = blobs.length;
      await act(async () => { get('[role="dialog"] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      if (blobs.length === before) throw new Error('Nothing was exported');
      const image = await loadImage(new Uint8Array(await blobs.at(-1)!.arrayBuffer()));
      const canvas = createCanvas(image.width, image.height), ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      return { width: image.width, height: image.height, data, at: (x: number, y: number) => [...data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)] as Pixel };
    },
  };
  return app;
}
