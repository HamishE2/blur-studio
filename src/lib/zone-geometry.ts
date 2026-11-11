import { snapRect, type AlignmentGuide, type Rect } from '@/lib/alignment-guides';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const resizeHandles: { id: ResizeHandle; x: number; y: number; cursor: string }[] = [
  { id: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { id: 'n', x: .5, y: 0, cursor: 'ns-resize' },
  { id: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { id: 'e', x: 1, y: .5, cursor: 'ew-resize' },
  { id: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
  { id: 's', x: .5, y: 1, cursor: 'ns-resize' },
  { id: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { id: 'w', x: 0, y: .5, cursor: 'ew-resize' },
];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Move only the grabbed edges; the opposite edges stay fixed, even when snapping. */
export function resizeZone(original: Rect & { id: string }, handle: ResizeHandle, dx: number, dy: number,
  image: { width: number; height: number }, zones: (Rect & { id: string })[], zoom: number, smartGuides: boolean,
): { rect: Rect; guides: AlignmentGuide[] } {
  const west = handle.includes('w'), east = handle.includes('e');
  const north = handle.includes('n'), south = handle.includes('s');
  const right = original.x + original.w, bottom = original.y + original.h;
  const minX = west ? 0 : original.x + 1, maxX = west ? right - 1 : image.width;
  const minY = north ? 0 : original.y + 1, maxY = north ? bottom - 1 : image.height;
  const x = west ? clamp(original.x + dx, minX, maxX) : east ? clamp(right + dx, minX, maxX) : original.x;
  const y = north ? clamp(original.y + dy, minY, maxY) : south ? clamp(bottom + dy, minY, maxY) : original.y;
  const snapped = smartGuides ? snapRect({ x, y, w: 0, h: 0 }, zones, [original.id], zoom, 'point', {
    minX: west || east ? minX : x, maxX: west || east ? maxX : x,
    minY: north || south ? minY : y, maxY: north || south ? maxY : y,
  }) : { rect: { x, y, w: 0, h: 0 }, guides: [] };
  const left = west ? snapped.rect.x : original.x, top = north ? snapped.rect.y : original.y;
  return {
    rect: { x: left, y: top, w: (east ? snapped.rect.x : right) - left, h: (south ? snapped.rect.y : bottom) - top },
    guides: snapped.guides.filter(guide => guide.axis === 'x' ? west || east : north || south),
  };
}

export type OverlapClick = { x: number; y: number; time: number; index: number; ids: string };
export function overlapClick(ids: string[], point: { x: number; y: number }, time: number, previous: OverlapClick | null): OverlapClick {
  const key = ids.join('|');
  const repeated = previous && previous.ids === key && time - previous.time < 700 &&
    Math.hypot(point.x - previous.x, point.y - previous.y) < 5;
  return { ...point, time, ids: key, index: repeated && ids.length ? (previous.index + 1) % ids.length : 0 };
}
