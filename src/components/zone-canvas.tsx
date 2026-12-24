import { useEffect, type RefObject } from 'react';

/**
 * blur: blurs the pixels inside it.
 * shape: solid fill and/or outline. Fill zones are shapes whose fill follows the surroundings.
 * lift: cuts the area at (sx, sy) of the original image, fills the hole with `fill`, and draws the cut-out at (x, y).
 *   Holes are part of the background (drawn under every zone); the cut-out stacks in zone order.
 */
export type ZoneKind = 'blur' | 'shape' | 'lift';
export type ShapeType = 'rect' | 'ellipse';
export interface Zone {
  id: string; name: string; kind: ZoneKind;
  x: number; y: number; w: number; h: number;
  shape: ShapeType; radius: number;
  blur: number;
  fill: string | null;
  /** Fill follows the pixels around the zone (around the source area for lifts). Off once a colour is picked. */
  auto: boolean;
  stroke: string | null; strokeWidth: number;
  sx: number; sy: number;
  full?: boolean;
}
export interface LocalImage { url: string; element: HTMLImageElement; name: string; width: number; height: number }

let scratch: { tile: HTMLCanvasElement; blurred: HTMLCanvasElement; lift: HTMLCanvasElement } | null = null;

function shapePath(ctx: CanvasRenderingContext2D, z: Zone, x: number, y: number, w: number, h: number, inset = 0) {
  const ix = x + inset, iy = y + inset, iw = Math.max(0, w - inset * 2), ih = Math.max(0, h - inset * 2);
  ctx.beginPath();
  if (z.shape === 'ellipse') ctx.ellipse(ix + iw / 2, iy + ih / 2, iw / 2, ih / 2, 0, 0, Math.PI * 2);
  else if (z.radius > 0) ctx.roundRect(ix, iy, iw, ih, Math.max(0, Math.min(z.radius - inset, iw / 2, ih / 2)));
  else ctx.rect(ix, iy, iw, ih);
}

/** A zone's box, and its source for moved areas, in whole pixels inside the image. */
export function zoneBounds(zone: Zone, image: { width: number; height: number }) {
  const x = Math.max(0, Math.round(zone.x)), y = Math.max(0, Math.round(zone.y));
  const w = Math.min(Math.round(zone.w), image.width - x), h = Math.min(Math.round(zone.h), image.height - y);
  const sx = Math.max(0, Math.min(Math.round(zone.sx), image.width - w)), sy = Math.max(0, Math.min(Math.round(zone.sy), image.height - h));
  return { x, y, w, h, sx, sy };
}

/**
 * Draws the image and its zones onto `output`. Zones are composited in order, so each zone
 * sees the result of the ones below it. Blur zones extend their edge pixels before blurring
 * and are clipped back to the zone, so pixels outside it never change.
 * Returns an error message, or '' on success.
 */
export function renderZones(output: HTMLCanvasElement, image: LocalImage, zones: Zone[]): string {
  scratch ??= { tile: document.createElement('canvas'), blurred: document.createElement('canvas'), lift: document.createElement('canvas') };
  const { tile, blurred, lift } = scratch;
  const ctx = output.getContext('2d'), tc = tile.getContext('2d'), bc = blurred.getContext('2d'), lc = lift.getContext('2d');
  if (!ctx || !tc || !bc || !lc || !('filter' in bc)) return 'This browser can’t edit canvas images.';
  try {
    ctx.clearRect(0, 0, image.width, image.height);
    ctx.drawImage(image.element, 0, 0);
    // Moved areas leave their gaps in the background, before any zone is drawn, so one
    // moved area's gap never paints over another's moved content.
    for (const zone of zones) {
      if (zone.kind !== 'lift') continue;
      const { w, h, sx, sy } = zoneBounds(zone, image);
      if (w < 1 || h < 1) continue;
      ctx.fillStyle = zone.fill ?? '#ffffff'; shapePath(ctx, zone, sx, sy, w, h); ctx.fill();
    }
    for (const zone of zones) {
      const { x, y, w, h, sx, sy } = zoneBounds(zone, image);
      if (w < 1 || h < 1) continue;

      if (zone.kind === 'shape') {
        if (zone.fill) { ctx.fillStyle = zone.fill; shapePath(ctx, zone, x, y, w, h); ctx.fill(); }
        if (zone.stroke && zone.strokeWidth > 0) {
          const sw = Math.min(zone.strokeWidth, w / 2, h / 2);
          ctx.strokeStyle = zone.stroke; ctx.lineWidth = sw;
          shapePath(ctx, zone, x, y, w, h, sw / 2); ctx.stroke();
        }
        continue;
      }

      if (zone.kind === 'lift') {
        // Content always comes from the original image, so it can't pick up other edits.
        lift.width = w; lift.height = h;
        lc.drawImage(image.element, sx, sy, w, h, 0, 0, w, h);
        ctx.save(); shapePath(ctx, zone, x, y, w, h); ctx.clip(); ctx.drawImage(lift, x, y); ctx.restore();
        continue;
      }

      // The blur reaches about three radii, so the extended edges go a little past that. Any less
      // and the zone's own edges could turn slightly see-through.
      const pad = Math.ceil(zone.blur * 3) + 2;
      tile.width = blurred.width = w + pad * 2;
      tile.height = blurred.height = h + pad * 2;
      tc.drawImage(output, x, y, w, h, pad, pad, w, h);
      tc.drawImage(output, x, y, w, 1, pad, 0, w, pad);
      tc.drawImage(output, x, y + h - 1, w, 1, pad, pad + h, w, pad);
      tc.drawImage(output, x, y, 1, h, 0, pad, pad, h);
      tc.drawImage(output, x + w - 1, y, 1, h, pad + w, pad, pad, h);
      tc.drawImage(output, x, y, 1, 1, 0, 0, pad, pad);
      tc.drawImage(output, x + w - 1, y, 1, 1, pad + w, 0, pad, pad);
      tc.drawImage(output, x, y + h - 1, 1, 1, 0, pad + h, pad, pad);
      tc.drawImage(output, x + w - 1, y + h - 1, 1, 1, pad + w, pad + h, pad, pad);
      bc.filter = `blur(${zone.blur}px)`;
      bc.drawImage(tile, 0, 0);
      bc.filter = 'none';
      ctx.save(); shapePath(ctx, zone, x, y, w, h); ctx.clip();
      // Remove the sharp pixels first. Where the image is see-through the blurred copy is too,
      // so anything left underneath would still be readable.
      // Along a curved edge both steps cover each pixel in part, so they're added together: drawing the
      // copy over what is left there would leave the edge see-through.
      ctx.clearRect(x, y, w, h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(blurred, pad, pad, w, h, x, y, w, h);
      ctx.restore();
    }
    return '';
  } catch {
    return 'This image couldn’t be processed. Try a smaller image.';
  }
}

/** Preview canvas. Redraws at most once per frame while zones are being dragged. */
export function ZoneCanvas({ image, zones, outputRef, onError, pixelated }: {
  image: LocalImage; zones: Zone[]; outputRef: RefObject<HTMLCanvasElement | null>;
  onError: (message: string) => void; pixelated: boolean;
}) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (outputRef.current) onError(renderZones(outputRef.current, image, zones)); });
    return () => cancelAnimationFrame(frame);
  }, [image, zones, outputRef, onError]);

  return <canvas ref={outputRef} width={image.width} height={image.height} role="img" aria-label={image.name}
    className="block" style={{ imageRendering: pixelated ? 'pixelated' : 'auto' }} />;
}
