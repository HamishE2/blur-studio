// jsdom has no canvas, image loading or layout. This backs them with Skia (the 2D engine
// Chromium uses), so tests read the real pixels the editor draws and exports.
import { createCanvas, type Canvas } from '@napi-rs/canvas';

type Backed = HTMLCanvasElement | HTMLImageElement;
const surfaces = new WeakMap<object, Canvas>();
const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

/** The Skia surface behind a canvas element. */
export function surface(el: HTMLCanvasElement): Canvas {
  let s = surfaces.get(el);
  if (!s || s.width !== el.width || s.height !== el.height) { s = createCanvas(el.width, el.height); surfaces.set(el, s); }
  return s;
}

/** One context per canvas for its whole life, as in a browser: resizing the canvas clears it but keeps the context. */
function context(el: HTMLCanvasElement): CanvasRenderingContext2D {
  const known = contexts.get(el);
  if (known) return known;
  const real = () => surface(el).getContext('2d') as unknown as Record<PropertyKey, unknown>;
  const drawImage = (source: Backed, ...rest: number[]) =>
    (real().drawImage as (...args: unknown[]) => void).call(real(), surfaces.get(source) ?? surface(source as HTMLCanvasElement), ...rest);
  const proxy = new Proxy({}, {
    has: (_, key) => key in real(),
    get: (_, key) => {
      if (key === 'drawImage') return drawImage;
      const target = real(), value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set: (_, key, value) => { real()[key] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  contexts.set(el, proxy);
  return proxy;
}

const proto = HTMLCanvasElement.prototype;
Object.defineProperty(proto, 'getContext', { configurable: true, value(this: HTMLCanvasElement) { return context(this); } });
Object.defineProperty(proto, 'toBlob', {
  configurable: true,
  value(this: HTMLCanvasElement, done: BlobCallback) { done(new Blob([new Uint8Array(surface(this).toBuffer('image/png'))], { type: 'image/png' })); },
});
// Setting either size clears a canvas, as in a browser.
for (const side of ['width', 'height'] as const) {
  const own = Object.getOwnPropertyDescriptor(proto, side)!;
  Object.defineProperty(proto, side, { ...own, set(this: HTMLCanvasElement, value: number) { own.set!.call(this, value); surfaces.delete(this); } });
}

/** An image element that is already loaded with `picture`. */
export function imageElement(picture: Canvas): HTMLImageElement {
  const el = document.createElement('img');
  Object.defineProperties(el, { naturalWidth: { value: picture.width }, naturalHeight: { value: picture.height } });
  surfaces.set(el, picture);
  return el;
}

let upcoming: Canvas | null = null;
/** Makes the next `new Image()` load `picture`. */
export const loadNext = (picture: Canvas) => { upcoming = picture; };
globalThis.Image = function () {
  const el = imageElement(upcoming!);
  Object.defineProperty(el, 'src', { set() { queueMicrotask(() => el.onload?.(new Event('load'))); } });
  return el;
} as unknown as typeof Image;

export const blobs: Blob[] = [];
URL.createObjectURL = object => { blobs.push(object as Blob); return `blob:test/${blobs.length}`; };
URL.revokeObjectURL = () => {};
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
// A 1000 x 800 canvas area, so small test images open at 100%.
Object.defineProperties(HTMLElement.prototype, {
  clientWidth: { configurable: true, get: () => 1000 }, clientHeight: { configurable: true, get: () => 800 },
  setPointerCapture: { configurable: true, value() {} }, releasePointerCapture: { configurable: true, value() {} },
  hasPointerCapture: { configurable: true, value: () => true },
});
HTMLAnchorElement.prototype.click = function () {};
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
