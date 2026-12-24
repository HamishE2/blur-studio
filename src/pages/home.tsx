import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Circle, Crop, Eye, Hand, Keyboard, Magnet, Minus, Move, MousePointer2, PaintBucket, Pipette, Plus, Redo2, Square, SquareDashed, Trash2, Undo2, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { NumberField } from '@/components/number-field';
import { ZoneCanvas, renderZones, type LocalImage, type ShapeType, type Zone } from '@/components/zone-canvas';
import { cn } from '@/lib/utils';
import { snapRect, type AlignmentGuide, type Rect } from '@/lib/alignment-guides';
import { resizeHandles, resizeZone, overlapClick, type ResizeHandle, type OverlapClick } from '@/lib/zone-geometry';
import { bringsBack, type BroughtBack } from '@/lib/hidden-content';
import { edgeColor, hasTransparency, normalizeHex, pixelColor, readPixels, type Pixels } from '@/lib/sample';

type DrawTool = 'blur' | 'fill' | 'rect' | 'ellipse' | 'lift';
type Tool = 'select' | 'crop' | DrawTool | 'eyedropper' | 'pan';
type PickTarget = 'fill' | 'stroke';
type View = { zoom: number; x: number; y: number };
/** `crop` is null when the whole image is kept. */
type Snapshot = { zones: Zone[]; selected: string[]; intensity: number; crop: Rect | null };
/** `empty`: the fill was last taken off, so the next box starts without one if it has an outline to show it by. */
type ShapeStyle = { fill: string | null; empty: boolean; stroke: string | null; strokeWidth: number; radius: number };
type Gesture = {
  type: 'create' | 'move' | 'resize' | 'pan' | 'crop-create' | 'crop-move' | 'crop-resize'; tool?: DrawTool;
  x: number; y: number; before: Snapshot; original?: Zone; handle?: ResizeHandle; cropStart?: Rect;
  view: View; client: { x: number; y: number }; latest: Zone[]; preview: Zone | null;
  /** The crop as last dragged. The screen may not have caught up with it when the button comes up. */
  crop?: Rect;
};

const MAX_ZONES = 60, MAX_BYTES = 25 * 1024 * 1024, MAX_PIXELS = 12_000_000, MAX_SIDE = 6000;
const MIN_ZOOM = 0.02, MAX_ZOOM = 8, ZOOM_STEP = 1.25, FIT_PADDING = 32, HISTORY_LIMIT = 100;
const ACCEPT = 'image/png,image/jpeg,image/webp,image/avif,image/gif,image/bmp';
const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl';
const DRAW_TOOLS: DrawTool[] = ['blur', 'fill', 'rect', 'ellipse', 'lift'];
const TOOL_NAME: Record<DrawTool, string> = { blur: 'Blur', fill: 'Fill', rect: 'Rectangle', ellipse: 'Ellipse', lift: 'Moved area' };
const TOOLS: { id: Tool; label: string; key: string; Icon: LucideIcon; divider?: boolean }[] = [
  { id: 'select', label: 'Select', key: 'V', Icon: MousePointer2 },
  { id: 'crop', label: 'Crop', key: 'C', Icon: Crop },
  { id: 'blur', label: 'Blur', key: 'B', Icon: SquareDashed, divider: true },
  { id: 'fill', label: 'Fill', key: 'F', Icon: PaintBucket },
  { id: 'lift', label: 'Move area', key: 'M', Icon: Move },
  { id: 'rect', label: 'Rectangle', key: 'R', Icon: Square, divider: true },
  { id: 'ellipse', label: 'Ellipse', key: 'O', Icon: Circle },
  { id: 'eyedropper', label: 'Eyedropper', key: 'I', Icon: Pipette, divider: true },
  { id: 'pan', label: 'Hand', key: 'H', Icon: Hand },
];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const isDrawTool = (t: Tool): t is DrawTool => (DRAW_TOOLS as Tool[]).includes(t);
const uid = (): string => globalThis.crypto?.randomUUID?.() ?? `z${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
const zoomAt = (view: View, next: number, cx: number, cy: number): View => {
  const zoom = clamp(next, MIN_ZOOM, MAX_ZOOM);
  return { zoom, x: cx - ((cx - view.x) / view.zoom) * zoom, y: cy - ((cy - view.y) / view.zoom) * zoom };
};
/** View that fits and centres `r` (image coordinates) in the element. */
const fitView = (r: Rect, el: HTMLElement): View => {
  const zoom = clamp(Math.min((el.clientWidth - FIT_PADDING * 2) / r.w, (el.clientHeight - FIT_PADDING * 2) / r.h, 1), MIN_ZOOM, MAX_ZOOM);
  return { zoom, x: Math.round((el.clientWidth - r.w * zoom) / 2 - r.x * zoom), y: Math.round((el.clientHeight - r.h * zoom) / 2 - r.y * zoom) };
};
const roundRect = (r: Rect): Rect => {
  const x = Math.round(r.x), y = Math.round(r.y);
  return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) };
};
const sameRect = (a: Rect | null, b: Rect | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
const contains = (r: Rect, p: { x: number; y: number }) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;
const roundZone = (z: Zone): Zone => {
  const x = Math.round(z.x), y = Math.round(z.y);
  return { ...z, x, y, w: Math.max(1, Math.round(z.x + z.w) - x), h: Math.max(1, Math.round(z.y + z.h) - y), sx: Math.round(z.sx), sy: Math.round(z.sy) };
};
const sameZones = (a: Zone[], b: Zone[]) => a.length === b.length && a.every((z, i) => z === b[i] || (Object.keys({ ...z, ...b[i] }) as (keyof Zone)[]).every(k => z[k] === b[i][k]));
const sameGeometry = (a: Zone[], b: Zone[]) => a.length === b.length && a.every((z, i) =>
  z.id === b[i].id && z.x === b[i].x && z.y === b[i].y && z.w === b[i].w && z.h === b[i].h && z.sx === b[i].sx && z.sy === b[i].sy);
const nextName = (zones: Zone[], label: string) => {
  const used = zones.map(z => z.name).filter(name => name.startsWith(`${label} `)).map(name => name.slice(label.length + 1));
  return `${label} ${Math.max(0, ...used.filter(rest => /^\d+$/.test(rest)).map(Number)) + 1}`;
};
/** With Shift held, a move follows only the axis it has travelled further along. */
const axisLock = (shift: boolean, dx: number, dy: number): 'x' | 'y' | null => !shift ? null : Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
/**
 * Lifted areas keep their offset when resized, so the captured area grows with the zone. It can grow
 * no further than the edge of the original image, because there is nothing past it to show.
 */
const keepLiftOffset = (original: Zone, next: Zone, image: { width: number; height: number }): Zone => {
  if (original.kind !== 'lift') return next;
  const dx = original.sx - original.x, dy = original.sy - original.y;
  const x = Math.max(next.x, -dx), y = Math.max(next.y, -dy);
  const w = Math.min(next.x + next.w, image.width - dx) - x, h = Math.min(next.y + next.h, image.height - dy) - y;
  return { ...next, x, y, w, h, sx: x + dx, sy: y + dy };
};
const takesFill = (z: Zone) => z.kind === 'shape' || z.kind === 'lift';

export function HomePage() {
  const [image, setImage] = useState<LocalImage | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [tool, setToolState] = useState<Tool>('blur');
  const [pickTarget, setPickTarget] = useState<PickTarget>('fill');
  const [intensity, setIntensity] = useState(12);
  const [shapeStyle, setShapeStyle] = useState<ShapeStyle>({ fill: '#d9d9d9', empty: false, stroke: null, strokeWidth: 2, radius: 0 });
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [preview, setPreview] = useState<Zone | null>(null);
  const [smartGuides, setSmartGuides] = useState(true);
  const [guides, setGuides] = useState<AlignmentGuide[]>([]);
  const [processingError, setProcessingError] = useState('');
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /** File name in the export dialog; null when it's closed. */
  const [exportName, setExportName] = useState<string | null>(null);
  const lastExportName = useRef<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(0);
  /** Zone whose name is being edited in the Zones list. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [spacePan, setSpacePan] = useState(false);
  const [dragging, setDragging] = useState<Gesture['type'] | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number; color: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  /** Hides outlines, handles and guides to show the result as it will export. */
  const [previewMode, setPreviewMode] = useState(false);
  /** Zones-list drag: the zone being dragged and the gap it would drop into. */
  const [listDrag, setListDrag] = useState<{ id: string; gap: number | null } | null>(null);
  const [crop, setCropState] = useState<Rect | null>(null);
  /** An edit that would make a moved area bring back hidden or cropped-out content, waiting for a yes. */
  const [reveal, setReveal] = useState<{ next: Zone[]; before: Snapshot; select?: string[]; what: BroughtBack } | null>(null);
  /** Zones to draw instead of the current ones while a drag would bring something back. */
  const [held, setHeld] = useState<Zone[] | null>(null);

  const spaceHeld = useRef(false);
  /** The blur slider was last changed with a key, not dragged. */
  const sliderKeyed = useRef(false);
  /** An arrow key is being held, and whether that hold has its undo step yet. */
  const arrowHold = useRef<'held' | 'recorded' | null>(null);
  /** Focus last moved by a press (mouse, touch or pen) rather than with Tab. */
  const pressedLast = useRef(false);
  const lastClick = useRef<OverlapClick | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const outputRef = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pendingBefore = useRef<Snapshot | null>(null);
  const loadGeneration = useRef(0);
  const autoFit = useRef(true);
  const pixels = useRef<{ url: string; data: Pixels; seeThrough?: boolean } | null>(null);
  const shownPixels = useRef<{ zones: Zone[]; data: Pixels } | null>(null);
  const toolBeforeEyedropper = useRef<Tool>('select');
  const toolBeforeCrop = useRef<Tool>('select');
  const errorId = useRef(0);
  const handlers = useRef<{ key: (e: KeyboardEvent) => void; open: (file?: File | null) => void } | null>(null);

  const zoom = view.zoom;
  const locked = busy || exporting;
  const active = zones.find(z => z.id === selected.at(-1));
  const selectedZones = zones.filter(z => selected.includes(z.id));
  const selectedBlurs = selectedZones.filter(z => z.kind === 'blur');
  const fillTargets = selectedZones.filter(takesFill);
  const strokeTargets = selectedZones.filter(z => z.kind === 'shape');
  const blurValue = selectedBlurs.at(-1)?.blur ?? intensity;
  const fillZone = fillTargets.at(-1), strokeZone = strokeTargets.at(-1), shapeZone = selectedZones.at(-1);
  const pickTargets = (t: PickTarget) => t === 'fill' ? fillTargets : strokeTargets.filter(z => z.stroke);
  const canPick = pickTargets('fill').length > 0 || pickTargets('stroke').length > 0;
  const fullRect: Rect | null = image ? { x: 0, y: 0, w: image.width, h: image.height } : null;
  const cropRect = crop ?? fullRect;
  /** Editing the crop shows the whole image; Preview always shows the cropped result. */
  const cropping = tool === 'crop' && !previewMode;
  /** What the view shows: the whole image while cropping, otherwise the crop. */
  const frame = cropping ? fullRect : cropRect;
  const frameKey = frame ? `${frame.x},${frame.y},${frame.w},${frame.h}` : '';
  /** Stores a crop, treating the whole image as no crop. */
  const setCrop = (r: Rect | null) => setCropState(r && image && r.x <= 0 && r.y <= 0 && r.w >= image.width && r.h >= image.height ? null : r);

  const reportProcessingError = useCallback((message: string) => setProcessingError(message), []);
  const showError = (text: string) => setError({ id: ++errorId.current, text });
  const announce = (text: string) => setAnnouncement(text);

  // History
  const snapshot = (): Snapshot => ({ zones, selected, intensity, crop });
  const remember = (s = snapshot()) => {
    setFuture([]);
    // Holding an arrow key is one step, however many times it repeats.
    if (arrowHold.current === 'recorded') return;
    if (arrowHold.current === 'held') arrowHold.current = 'recorded';
    setPast(h => [...h.slice(-(HISTORY_LIMIT - 1)), s]);
  };
  const restore = (s: Snapshot) => { setZones(s.zones); setSelected(s.selected); setIntensity(s.intensity); setCropState(s.crop); };
  const undo = () => {
    const s = past.at(-1); if (!s) return;
    setFuture(f => [...f, snapshot()]); setPast(h => h.slice(0, -1)); restore(s); announce('Undo');
  };
  const redo = () => {
    const s = future.at(-1); if (!s) return;
    setPast(h => [...h, snapshot()]); setFuture(f => f.slice(0, -1)); restore(s); announce('Redo');
  };

  // Automatic fills read the original image, so they never sample other zones.
  const getPixels = () => {
    if (!image) return null;
    if (pixels.current?.url !== image.url) {
      const data = readPixels(image.element, image.width, image.height);
      if (!data) return null;
      pixels.current = { url: image.url, data };
    }
    return pixels.current.data;
  };
  /** The picture as it is on screen, for the eyedropper. It never gives the original of something hidden. */
  const getShownPixels = () => {
    const canvas = outputRef.current; if (!image || !canvas) return null;
    if (shownPixels.current?.zones !== zones) {
      // Draw first: the canvas can be a frame behind, and may not have the latest cover yet.
      const data = renderZones(canvas, image, zones) ? null : readPixels(canvas, image.width, image.height);
      shownPixels.current = data && { zones, data };
    }
    return shownPixels.current?.data ?? null;
  };
  const autoColor = (p: Pixels, z: Zone) => edgeColor(p, z.kind === 'lift' ? { x: z.sx, y: z.sy, w: z.w, h: z.h } : z);
  const resample = (list: Zone[]) => {
    if (!list.some(z => takesFill(z) && z.auto)) return list;
    const p = getPixels(); if (!p) return list;
    return list.map(z => takesFill(z) && z.auto ? { ...z, fill: autoColor(p, z) } : z);
  };
  /** Whether an edit would make a moved area bring back something hidden or cropped out. */
  const broughtBack = (before: Snapshot, next: Zone[]) => {
    if (!image || ![...before.zones, ...next].some(z => z.kind === 'lift')) return null;
    const data = getPixels();
    if (data && pixels.current) pixels.current.seeThrough ??= hasTransparency(data);
    return bringsBack(before.zones, next, image, data, !!pixels.current?.seeThrough, before.crop);
  };
  const apply = (next: Zone[], before: Snapshot, select?: string[]) => {
    const list = resample(next);
    // An edit that changes nothing isn't a step, and leaves Redo alone.
    if (!sameZones(before.zones, list)) remember(before);
    setZones(list); if (select) setSelected(select);
  };
  /** Records an edit, and selects `select` with it. Asks first, and returns false, when a moved area would bring back content that is hidden or cropped out now. */
  const commit = (next: Zone[], before = snapshot(), select?: string[]): boolean => {
    const what = broughtBack(before, next);
    if (!what) { apply(next, before, select); return true; }
    setZones(before.zones); setReveal({ next, before, select, what });
    return false;
  };
  /** Shows a drag in progress. The picture itself waits while the drag would bring something back. */
  const showDrag = (g: Gesture) => { setZones(g.latest); setHeld(broughtBack(g.before, g.latest) ? g.before.zones : null); };
  const editSelected = (fn: (z: Zone) => Zone | null) => commit(zones.map(z => selected.includes(z.id) ? fn(z) ?? z : z));

  const setTool = (next: Tool, target?: PickTarget) => {
    if (next === 'eyedropper') {
      const t = target ?? (pickTargets('fill').length ? 'fill' : 'stroke');
      if (!pickTargets(t).length) return;
      setPickTarget(t);
      if (tool !== 'eyedropper') toolBeforeEyedropper.current = tool;
    }
    if (next === 'crop' && tool !== 'crop') toolBeforeCrop.current = tool === 'eyedropper' ? 'select' : tool;
    // Entering or leaving crop changes what the view frames, so refit.
    if ((next === 'crop') !== (tool === 'crop')) autoFit.current = true;
    setHover(null); setPreviewMode(false); setToolState(next);
  };
  const togglePreview = () => {
    if (!image) return;
    if (tool === 'crop') autoFit.current = true; // the frame switches between the whole image and the crop
    pointerEnd(true); setHover(null); setGuides([]); setPreviewMode(v => !v); };
  const exitEyedropper = () => { setHover(null); setToolState(toolBeforeEyedropper.current); };
  const exitCrop = () => setTool(toolBeforeCrop.current);

  // View
  const viewportCenter = () => { const v = viewportRef.current; return v ? { x: v.clientWidth / 2, y: v.clientHeight / 2 } : { x: 0, y: 0 }; };
  const zoomTo = (next: number) => { if (!image) return; autoFit.current = false; const c = viewportCenter(); setView(v => zoomAt(v, next, c.x, c.y)); };
  const zoomBy = (factor: number) => zoomTo(zoom * factor);
  const fit = () => { const v = viewportRef.current; if (!frame || !v) return; autoFit.current = true; setView(fitView(frame, v)); };
  const panBy = (dx: number, dy: number) => { autoFit.current = false; setView(v => ({ ...v, x: v.x + dx, y: v.y + dy })); };

  useEffect(() => {
    const v = viewportRef.current; if (!frame || !v) return;
    if (autoFit.current) setView(fitView(frame, v));
    const observer = new ResizeObserver(() => { if (autoFit.current) setView(fitView(frame, v)); });
    observer.observe(v);
    return () => observer.disconnect();
  }, [image, frameKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);
  useEffect(() => () => { loadGeneration.current += 1; }, []);
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(t);
  }, [error]);
  useEffect(() => { if (processingError) showError(processingError); }, [processingError]);
  useEffect(() => { if (tool === 'eyedropper' && !pickTargets(pickTarget).length) exitEyedropper(); });
  const hasEdits = zones.length > 0 || !!crop;
  useEffect(() => {
    if (!hasEdits) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasEdits]);

  // File handling
  async function openFile(file?: File | null) {
    if (!file || locked) return;
    if ((file.type && !file.type.startsWith('image/')) || file.type === 'image/svg+xml') { showError('Unsupported file. Use PNG, JPEG, WebP, AVIF, GIF or BMP.'); return; }
    if (file.size > MAX_BYTES) { showError('Image is larger than 25 MB.'); return; }
    const generation = ++loadGeneration.current, url = URL.createObjectURL(file), element = new Image();
    setBusy(true);
    try {
      // `load` rather than `decode()`: decode can stall while the page is in the background.
      await new Promise<void>((resolve, reject) => { element.onload = () => resolve(); element.onerror = () => reject(); element.src = url; });
      if (!element.naturalWidth) throw new Error('empty image');
      if (generation !== loadGeneration.current) { URL.revokeObjectURL(url); return; }
      const { naturalWidth: width, naturalHeight: height } = element;
      if (width * height > MAX_PIXELS || Math.max(width, height) > MAX_SIDE) {
        URL.revokeObjectURL(url); showError(`${width} × ${height} is too large. Limit: 12 MP, 6000 px per side.`); return;
      }
      gesture.current = null; lastClick.current = null; pendingBefore.current = null; spaceHeld.current = false; pixels.current = null; shownPixels.current = null;
      setImage({ url, element, name: file.name || 'pasted-image.png', width, height });
      lastExportName.current = null;
      setZones([]); setSelected([]); setPast([]); setFuture([]); setPreview(null); setGuides([]);
      setSpacePan(false); setDragging(null); setHover(null); setProcessingError(''); setError(null); setPreviewMode(false); setCropState(null); setReveal(null); setHeld(null);
      if (tool === 'eyedropper' || tool === 'pan' || tool === 'crop') setToolState('blur');
      const v = viewportRef.current; autoFit.current = true;
      if (v) setView(fitView({ x: 0, y: 0, w: width, h: height }, v));
    } catch {
      URL.revokeObjectURL(url);
      if (generation === loadGeneration.current) showError('This image couldn’t be opened.');
    } finally {
      if (generation === loadGeneration.current) setBusy(false);
    }
  }

  const canExport = !!image && !locked && !processingError;
  /** The edited, cropped image as a PNG. */
  async function renderPng(): Promise<Blob> {
    const canvas = outputRef.current; if (!image || !canvas) throw new Error('no image');
    // Render synchronously so the file always matches the current zones, even if the
    // preview's pending frame hasn't drawn yet.
    const failure = renderZones(canvas, image, held ?? zones);
    if (failure) throw new Error(failure);
    let out = canvas;
    if (crop) {
      out = document.createElement('canvas'); out.width = crop.w; out.height = crop.h;
      const ctx = out.getContext('2d'); if (!ctx) throw new Error('no context');
      ctx.drawImage(canvas, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
    }
    const blob = await new Promise<Blob | null>(resolve => out.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('toBlob failed');
    return blob;
  }
  function openExport() {
    if (!canExport || !image) return;
    pointerEnd(true);
    setExportName(lastExportName.current ?? `${image.name.replace(/\.[^.]+$/, '') || 'image'}-edited`);
  }
  async function exportPng(name: string) {
    if (!canExport) return;
    const fileName = name.trim().replace(/\.png$/i, '').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'image';
    lastExportName.current = fileName; setExportName(null);
    setExporting(true);
    try {
      const url = URL.createObjectURL(await renderPng()), link = document.createElement('a');
      link.href = url; link.download = `${fileName}.png`;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      announce('Exported');
    } catch { showError('Export failed.'); }
    finally { setExporting(false); }
  }
  async function copyPng() {
    if (!canExport) return;
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') { showError('This browser can’t copy images.'); return; }
    setExporting(true);
    try {
      // Hand the clipboard a promise so the write starts inside the click's user activation.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderPng() })]);
      setCopied(true); announce('Copied');
      window.clearTimeout(copiedTimer.current); copiedTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch { showError('Couldn’t copy the image.'); }
    finally { setExporting(false); }
  }

  // Zone editing
  function makeZone(kind: DrawTool, rect: Rect, list: Zone[], id = uid()): Zone {
    const base: Zone = {
      id, kind: 'shape', name: nextName(list, TOOL_NAME[kind]), ...rect, sx: rect.x, sy: rect.y,
      shape: 'rect', radius: 0, blur: intensity, fill: null, auto: false, stroke: null, strokeWidth: shapeStyle.strokeWidth,
    };
    if (kind === 'blur') return { ...base, kind: 'blur' };
    if (kind === 'fill') return { ...base, fill: '#ffffff', auto: true };
    if (kind === 'lift') return { ...base, kind: 'lift', fill: '#ffffff', auto: true };
    return { ...base, shape: kind === 'ellipse' ? 'ellipse' : 'rect', fill: shapeStyle.empty && shapeStyle.stroke ? null : shapeStyle.fill, stroke: shapeStyle.stroke, radius: kind === 'rect' ? shapeStyle.radius : 0 };
  }
  function addZone(kind: DrawTool, full = false) {
    if (!image || locked) return;
    if (full) {
      const existing = zones.find(z => z.full && z.kind === 'blur');
      if (existing) { commit(zones.map(z => z.id === existing.id ? { ...z, x: 0, y: 0, w: image.width, h: image.height, shape: 'rect', radius: 0 } : z)); setSelected([existing.id]); return; }
    }
    if (zones.length >= MAX_ZONES) { showError(`Limit of ${MAX_ZONES} zones reached.`); return; }
    // New zones go in the middle of what is kept, so they can be seen.
    const area = full || !cropRect ? { x: 0, y: 0, w: image.width, h: image.height } : cropRect;
    const w = full ? area.w : Math.max(1, Math.round(area.w / 3)), h = full ? area.h : Math.max(1, Math.round(area.h / 3));
    const offset = (zones.filter(z => !z.full).length % 6) * Math.round(Math.min(w, h) * 0.08);
    const x = full ? 0 : area.x + clamp(Math.round((area.w - w) / 2) + offset, 0, area.w - w);
    const y = full ? 0 : area.y + clamp(Math.round((area.h - h) / 2) + offset, 0, area.h - h);
    const z = { ...makeZone(kind, { x, y, w, h }, zones), ...(full ? { full: true, name: 'Whole image' } : {}) };
    commit([...zones, z], undefined, [z.id]);
  }
  function deleteZones(ids = selected) {
    if (!ids.length) return;
    const deleted = commit(zones.filter(z => !ids.includes(z.id)), undefined, selected.filter(id => !ids.includes(id)));
    if (deleted) announce(ids.length === 1 ? 'Zone deleted' : `${ids.length} zones deleted`);
  }
  function duplicate() {
    if (!image || !selectedZones.length) return;
    if (zones.length + selectedZones.length > MAX_ZONES) { showError(`Limit of ${MAX_ZONES} zones reached.`); return; }
    let all = zones;
    const copies = selectedZones.map(z => {
      const label = z.name.replace(/ \d+$/, '');
      const copy = { ...z, id: uid(), full: false, name: nextName(all, label), x: clamp(z.x + 16, 0, image.width - z.w), y: clamp(z.y + 16, 0, image.height - z.h) };
      all = [...all, copy]; return copy;
    });
    commit(all, undefined, copies.map(c => c.id));
  }
  /** Changes stacking order. Zones later in the array draw on top. Selected zones keep their relative order. */
  function arrange(dir: 'forward' | 'backward' | 'front' | 'back') {
    if (!selected.length) return;
    let next = [...zones];
    const isSel = (z: Zone) => selected.includes(z.id);
    if (dir === 'front') next = [...next.filter(z => !isSel(z)), ...next.filter(isSel)];
    else if (dir === 'back') next = [...next.filter(isSel), ...next.filter(z => !isSel(z))];
    else if (dir === 'forward') {
      for (let i = next.length - 2; i >= 0; i--) if (isSel(next[i]) && !isSel(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]];
    } else {
      for (let i = 1; i < next.length; i++) if (isSel(next[i]) && !isSel(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]];
    }
    if (next.some((z, i) => z !== zones[i])) commit(next);
  }
  /** Drops a zone at a gap in the Zones list, which shows the top zone first. `gap` 0 is above the first row. */
  function dropInList(id: string, gap: number) {
    const list = [...zones].reverse(), from = list.findIndex(z => z.id === id);
    if (from < 0) return;
    const to = from < gap ? gap - 1 : gap;
    if (to === from) return;
    const [z] = list.splice(from, 1); list.splice(to, 0, z);
    commit(list.reverse(), undefined, [id]);
  }
  /** Whether `s` looks different from what is there now. The blur radius on its own shows only with no blur selected. */
  const differs = (s: { zones: Zone[]; intensity: number }) => !sameZones(s.zones, zones) || (!selectedBlurs.length && s.intensity !== intensity);
  /** `live` previews without a history entry, like `setColor`. */
  function updateBlur(value: number, live = false) {
    const v = clamp(Math.round(value), 1, 50);
    const next = zones.map(z => z.kind === 'blur' && selected.includes(z.id) ? { ...z, blur: v } : z);
    if (!live && differs({ zones: next, intensity: v })) remember();
    setZones(next); setIntensity(v);
  }
  /** Colour edits. `live` previews without a history entry; the next commit or flush records one. */
  function setColor(target: PickTarget, color: string, live = false) {
    const next = zones.map(z => !selected.includes(z.id) ? z
      : target === 'fill' ? (takesFill(z) ? { ...z, fill: color, auto: false } : z)
      : (z.kind === 'shape' ? { ...z, stroke: color } : z));
    if (strokeTargets.length) setShapeStyle(s => ({ ...s, [target]: color, ...(target === 'fill' ? { empty: false } : {}) }));
    if (live) { pendingBefore.current ??= snapshot(); setZones(next); return; }
    commit(next, pendingBefore.current ?? snapshot()); pendingBefore.current = null;
  }
  function flushPending() {
    if (pendingBefore.current && differs(pendingBefore.current)) remember(pendingBefore.current);
    pendingBefore.current = null;
  }
  function toggleFill(on: boolean) {
    const color = shapeStyle.fill ?? '#d9d9d9';
    editSelected(z => z.kind === 'shape' ? { ...z, fill: on ? color : null, auto: false } : null);
    setShapeStyle(s => ({ ...s, fill: color, empty: !on }));
  }
  function toggleStroke(on: boolean) {
    const color = shapeStyle.stroke ?? '#1f1f1f';
    editSelected(z => z.kind === 'shape' ? { ...z, stroke: on ? color : null, strokeWidth: z.strokeWidth || 2 } : null);
    setShapeStyle(s => ({ ...s, stroke: on ? color : null }));
  }
  function setStrokeWidth(value: number) {
    const v = clamp(Math.round(value), 1, 200);
    editSelected(z => z.kind === 'shape' ? { ...z, strokeWidth: v } : null);
    setShapeStyle(s => ({ ...s, strokeWidth: v }));
  }
  function setShape(shape: ShapeType) { editSelected(z => ({ ...z, shape })); }
  function setRadius(value: number) {
    const v = clamp(Math.round(value), 0, 3000);
    editSelected(z => z.shape === 'rect' ? { ...z, radius: v } : null);
    setShapeStyle(s => ({ ...s, radius: v }));
  }
  function setAutoFill() { editSelected(z => takesFill(z) && z.fill ? { ...z, auto: true } : null); }
  function setGeometry(field: 'x' | 'y' | 'w' | 'h', value: number) {
    if (!image || !active) return;
    const z = { ...active, full: false }, v = Math.round(value);
    if (field === 'x') z.x = clamp(v, 0, image.width - z.w);
    if (field === 'y') z.y = clamp(v, 0, image.height - z.h);
    if (field === 'w') z.w = clamp(v, 1, image.width - z.x);
    if (field === 'h') z.h = clamp(v, 1, image.height - z.y);
    const next = field === 'w' || field === 'h' ? keepLiftOffset(active, z, image) : z;
    if (next[field] !== active[field]) commit(zones.map(row => row.id === next.id ? next : row));
  }
  function nudge(dx: number, dy: number) {
    if (!image || !selectedZones.length) return;
    const bx = clamp(dx, -Math.min(...selectedZones.map(z => z.x)), image.width - Math.max(...selectedZones.map(z => z.x + z.w)));
    const by = clamp(dy, -Math.min(...selectedZones.map(z => z.y)), image.height - Math.max(...selectedZones.map(z => z.y + z.h)));
    if (bx || by) commit(zones.map(z => selected.includes(z.id) ? { ...z, x: z.x + bx, y: z.y + by, full: false } : z));
  }
  function selectFromList(id: string, additive: boolean) {
    setSelected(additive ? (selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]) : [id]);
  }
  function toggleGuides() { setSmartGuides(v => !v); setGuides([]); }

  // Pointer gestures on the canvas
  function position(e: ReactPointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left - view.x) / zoom, y: (e.clientY - rect.top - view.y) / zoom };
  }
  const inImage = (p: { x: number; y: number }) => !!image && p.x >= 0 && p.y >= 0 && p.x <= image.width && p.y <= image.height;
  /** Inside the visible area: the crop, or the whole image while cropping. */
  const inFrame = (p: { x: number; y: number }) => !!frame && contains(frame, p);

  function cropDown(base: Omit<Gesture, 'type'>, p: { x: number; y: number }, handleId?: ResizeHandle) {
    const start = cropRect!;
    if (handleId) gesture.current = { ...base, type: 'crop-resize', handle: handleId, cropStart: start };
    // With no crop yet the box is the whole image, so dragging inside it draws a new crop.
    else if (crop && contains(start, p)) gesture.current = { ...base, type: 'crop-move', cropStart: start };
    else if (inImage(p)) gesture.current = { ...base, type: 'crop-create', x: p.x, y: p.y, cropStart: start };
  }
  function cropMove(g: Gesture, p: { x: number; y: number }, shift: boolean) {
    if (!image || !g.cropStart) return;
    const show = (r: Rect) => { g.crop = r; setCropState(r); };
    const s = g.cropStart, dx = p.x - g.x, dy = p.y - g.y;
    const imageBounds = { minX: 0, maxX: image.width, minY: 0, maxY: image.height };
    if (g.type === 'crop-resize' && g.handle) {
      const r = resizeZone({ id: 'crop', ...s }, g.handle, dx, dy, image, zones, zoom, smartGuides);
      setGuides(r.guides); show(r.rect); return;
    }
    if (g.type === 'crop-move') {
      const minX = -s.x, maxX = image.width - s.x - s.w, minY = -s.y, maxY = image.height - s.y - s.h;
      const lock = axisLock(shift, dx, dy);
      const rect = { ...s, x: s.x + (lock === 'y' ? 0 : clamp(dx, minX, maxX)), y: s.y + (lock === 'x' ? 0 : clamp(dy, minY, maxY)) };
      const r = smartGuides ? snapRect(rect, zones, [], zoom, 'move', { minX: s.x + minX, maxX: s.x + maxX, minY: s.y + minY, maxY: s.y + maxY }) : { rect, guides: [] };
      setGuides(lock ? r.guides.filter(gd => gd.axis === lock) : r.guides);
      show({ x: lock === 'y' ? s.x : r.rect.x, y: lock === 'x' ? s.y : r.rect.y, w: s.w, h: s.h }); return;
    }
    const end = { x: clamp(p.x, 0, image.width), y: clamp(p.y, 0, image.height), w: 0, h: 0 };
    const r = smartGuides && !shift ? snapRect(end, zones, [], zoom, 'point', imageBounds) : { rect: end, guides: [] };
    let ex = r.rect.x, ey = r.rect.y;
    if (shift) {
      const size = Math.min(Math.max(Math.abs(ex - g.x), Math.abs(ey - g.y)), ex >= g.x ? image.width - g.x : g.x, ey >= g.y ? image.height - g.y : g.y);
      ex = g.x + Math.sign(ex - g.x || 1) * size; ey = g.y + Math.sign(ey - g.y || 1) * size;
    }
    setGuides(r.guides);
    show({ x: Math.min(g.x, ex), y: Math.min(g.y, ey), w: Math.abs(ex - g.x), h: Math.abs(ey - g.y) });
  }
  function cropEnd(g: Gesture) {
    const last = g.crop ?? crop;
    const next = last && last.w * zoom >= 4 && last.h * zoom >= 4 ? roundRect(last) : null;
    if (!next) { setCropState(g.before.crop); return; }
    setCrop(next);
    const stored = image && next.x <= 0 && next.y <= 0 && next.w >= image.width && next.h >= image.height ? null : next;
    if (!sameRect(stored, g.before.crop)) remember(g.before);
  }
  function setCropField(field: 'x' | 'y' | 'w' | 'h', value: number) {
    if (!image || !cropRect) return;
    const r = { ...cropRect }, v = Math.round(value);
    if (field === 'x') r.x = clamp(v, 0, image.width - r.w);
    if (field === 'y') r.y = clamp(v, 0, image.height - r.h);
    if (field === 'w') r.w = clamp(v, 1, image.width - r.x);
    if (field === 'h') r.h = clamp(v, 1, image.height - r.y);
    if (r[field] === cropRect[field]) return;
    remember(); setCrop(r);
  }
  function resetCrop() { if (crop) { remember(); setCropState(null); } }

  /**
   * Applies a value still being typed before a press is handled. Pressing the canvas or the slider moves
   * focus and starts an edit in one event, and that edit has to build on the typed value, not replace it.
   */
  function commitTyping(e: ReactPointerEvent<HTMLElement>) {
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && !e.currentTarget.contains(field)) flushSync(() => field.blur());
  }
  function pointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!image || locked || reveal || gesture.current || !e.isPrimary || (e.button !== 0 && e.button !== 1)) return;
    e.currentTarget.focus({ preventScroll: true }); e.preventDefault(); setGuides([]); flushPending();
    const p = position(e), before = snapshot();
    const base = { ...p, before, view, client: { x: e.clientX, y: e.clientY }, latest: before.zones, preview: null };
    const handleName = e.target instanceof HTMLElement ? e.target.dataset.resize : undefined;
    const handle = selected.length === 1 && active ? resizeHandles.find(h => h.id === handleName)?.id : undefined;
    const cropHandleName = e.target instanceof HTMLElement ? e.target.dataset.cropResize : undefined;
    const hits = inFrame(p) ? [...zones].reverse().filter(z => contains(z, p)) : [];
    const startMove = (hit: Zone, ids: string[]) => {
      setSelected(ids);
      gesture.current = { ...base, type: 'move', before: { ...before, selected: ids }, original: { ...hit } };
    };

    if (e.button === 1 || spaceHeld.current || tool === 'pan' || previewMode) {
      gesture.current = { ...base, type: 'pan' }; autoFit.current = false;
    } else if (tool === 'crop') {
      cropDown(base, p, resizeHandles.find(h => h.id === cropHandleName)?.id);
      if (!gesture.current) return;
    } else if (tool === 'eyedropper') {
      const data = getShownPixels();
      if (data && inFrame(p)) { setColor(pickTarget, pixelColor(data, p.x, p.y)); exitEyedropper(); }
      return;
    } else if (handle && active) {
      gesture.current = { ...base, type: 'resize', handle, before: { ...before, selected: [active.id] }, original: { ...active } };
    } else if (isDrawTool(tool) && !e.shiftKey && hits.some(z => selected.includes(z.id))) {
      // Drawing tools drag an already-selected zone instead of starting a new one.
      const hit = hits.find(z => selected.includes(z.id))!;
      startMove(hit, [...selected.filter(id => id !== hit.id), hit.id]);
    } else if (isDrawTool(tool)) {
      if (!inFrame(p)) return;
      if (zones.length >= MAX_ZONES) { showError(`Limit of ${MAX_ZONES} zones reached.`); return; }
      const start = { ...p, w: 0, h: 0 };
      const snapped = smartGuides ? snapRect(start, zones, [], zoom, 'point', { minX: 0, maxX: image.width, minY: 0, maxY: image.height }) : { rect: start, guides: [] };
      const next = makeZone(tool, snapped.rect, zones, 'preview');
      gesture.current = { ...base, type: 'create', tool, x: snapped.rect.x, y: snapped.rect.y, preview: next };
      setGuides(snapped.guides); setPreview(next);
    } else {
      lastClick.current = overlapClick(hits.map(z => z.id), { x: e.clientX, y: e.clientY }, Date.now(), lastClick.current);
      const hit = hits[lastClick.current.index];
      if (!hit) { setSelected([]); return; }
      if (e.shiftKey || e.ctrlKey || e.metaKey) { selectFromList(hit.id, true); return; }
      startMove(hit, selected.includes(hit.id) ? [...selected.filter(id => id !== hit.id), hit.id] : [hit.id]);
    }
    setDragging(gesture.current?.type ?? null);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function pointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!image) return;
    if (!g) {
      if (tool !== 'eyedropper' || previewMode) return;
      const p = position(e), data = inFrame(p) ? getShownPixels() : null, rect = e.currentTarget.getBoundingClientRect();
      setHover(data ? { x: e.clientX - rect.left, y: e.clientY - rect.top, color: pixelColor(data, p.x, p.y) } : null);
      return;
    }
    if (g.type === 'pan') { setView({ ...g.view, x: g.view.x + e.clientX - g.client.x, y: g.view.y + e.clientY - g.client.y }); return; }
    const p = position(e), dx = p.x - g.x, dy = p.y - g.y;
    if (g.type.startsWith('crop-')) { cropMove(g, p, e.shiftKey); return; }
    if (g.type === 'create' && g.preview) {
      const end = { x: clamp(p.x, 0, image.width), y: clamp(p.y, 0, image.height), w: 0, h: 0 };
      const snapped = smartGuides ? snapRect(end, g.before.zones, [], zoom, 'point', { minX: 0, maxX: image.width, minY: 0, maxY: image.height }) : { rect: end, guides: [] };
      let ex = snapped.rect.x, ey = snapped.rect.y;
      if (e.shiftKey) {
        // Constrain to a square or circle, within the image.
        const size = Math.min(Math.max(Math.abs(ex - g.x), Math.abs(ey - g.y)), ex >= g.x ? image.width - g.x : g.x, ey >= g.y ? image.height - g.y : g.y);
        ex = g.x + Math.sign(ex - g.x || 1) * size; ey = g.y + Math.sign(ey - g.y || 1) * size;
        setGuides([]);
      } else {
        const startGuides = smartGuides ? snapRect({ x: g.x, y: g.y, w: 0, h: 0 }, g.before.zones, [], zoom, 'point', { minX: g.x, maxX: g.x, minY: g.y, maxY: g.y }).guides : [];
        setGuides([...startGuides.filter(a => !snapped.guides.some(b => b.axis === a.axis && b.value === a.value)), ...snapped.guides]);
      }
      const rect = { x: Math.min(g.x, ex), y: Math.min(g.y, ey), w: Math.abs(ex - g.x), h: Math.abs(ey - g.y) };
      const data = g.preview.auto && rect.w >= 1 && rect.h >= 1 ? getPixels() : null;
      g.preview = { ...g.preview, ...rect, sx: rect.x, sy: rect.y, fill: data ? edgeColor(data, rect) : g.preview.fill };
      setPreview(g.preview); return;
    }
    if (g.type === 'resize' && g.original && g.handle) {
      const original = g.original;
      const snapped = resizeZone(original, g.handle, dx, dy, image, g.before.zones, zoom, smartGuides);
      setGuides(snapped.guides);
      g.latest = g.before.zones.map(z => z.id === original.id ? keepLiftOffset(original, { ...z, ...snapped.rect, full: false }, image) : z);
      showDrag(g); return;
    }
    const moving = g.before.zones.filter(z => g.before.selected.includes(z.id));
    const anchor = g.original; if (!anchor || !moving.length) return;
    const minX = -Math.min(...moving.map(z => z.x)), maxX = image.width - Math.max(...moving.map(z => z.x + z.w));
    const minY = -Math.min(...moving.map(z => z.y)), maxY = image.height - Math.max(...moving.map(z => z.y + z.h));
    const lock = axisLock(e.shiftKey, dx, dy);
    const rect = { ...anchor, x: anchor.x + (lock === 'y' ? 0 : clamp(dx, minX, maxX)), y: anchor.y + (lock === 'x' ? 0 : clamp(dy, minY, maxY)) };
    const snapped = smartGuides ? snapRect(rect, g.before.zones, g.before.selected, zoom, 'move', { minX: anchor.x + minX, maxX: anchor.x + maxX, minY: anchor.y + minY, maxY: anchor.y + maxY }) : { rect, guides: [] };
    const bx = lock === 'y' ? 0 : snapped.rect.x - anchor.x, by = lock === 'x' ? 0 : snapped.rect.y - anchor.y;
    setGuides(lock ? snapped.guides.filter(gd => gd.axis === lock) : snapped.guides);
    g.latest = g.before.zones.map(z => g.before.selected.includes(z.id) ? { ...z, x: z.x + bx, y: z.y + by, full: false } : z);
    showDrag(g);
    if (Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) >= 5) lastClick.current = null;
  }

  function pointerEnd(cancel = false) {
    setGuides([]); setDragging(null); setHeld(null);
    const g = gesture.current; if (!g) return;
    gesture.current = null; setPreview(null);
    if (cancel) {
      if (g.type === 'pan') setView(g.view);
      else if (g.type.startsWith('crop-')) setCropState(g.before.crop);
      else { setZones(g.before.zones); setSelected(g.before.selected); }
      return;
    }
    if (g.type.startsWith('crop-')) cropEnd(g);
    else if (g.type === 'create' && g.tool) {
      const pv = g.preview;
      if (!pv || pv.w * zoom < 3 || pv.h * zoom < 3) return;
      const z = roundZone({ ...pv, id: uid(), name: nextName(g.before.zones, TOOL_NAME[g.tool]) });
      commit([...g.before.zones, z], g.before, [z.id]);
    } else if (g.type === 'move' || g.type === 'resize') {
      const next = g.latest.map(roundZone);
      if (sameGeometry(next, g.before.zones)) setZones(g.before.zones); else commit(next, g.before);
    }
  }

  // Keyboard
  function onKey(e: KeyboardEvent) {
    if (shortcutsOpen || exportName !== null || reveal || e.defaultPrevented) return;
    const t = e.target instanceof HTMLElement ? e.target : null;
    // The blur slider needs no exception: it marks the keys it uses as handled, so they stop above.
    if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
    const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (gesture.current) pointerEnd(true);
      else if (previewMode) setPreviewMode(false);
      else if (tool === 'eyedropper') exitEyedropper();
      else if (tool === 'crop') exitCrop();
      else setSelected([]);
      spaceHeld.current = false; setSpacePan(false); return;
    }
    if (locked) return;
    if (mod && key === 'o') { e.preventDefault(); fileRef.current?.click(); return; }
    if (mod && key === 's') { e.preventDefault(); openExport(); return; }
    if (mod && e.shiftKey && key === 'c') { e.preventDefault(); void copyPng(); return; }
    if (e.key === 'F2' && selected.length === 1 && !gesture.current) { e.preventDefault(); setRenaming(selected[0]); return; }
    if (gesture.current) return;
    if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && key === 'y') { e.preventDefault(); redo(); return; }
    if (mod && key === 'a' && image) { e.preventDefault(); setSelected(zones.map(z => z.id)); return; }
    if (mod && key === 'd') { e.preventDefault(); duplicate(); return; }
    const bracket = e.code === 'BracketRight' || e.key === ']' || e.key === '}' ? 'up'
      : e.code === 'BracketLeft' || e.key === '[' || e.key === '{' ? 'down' : null;
    if (mod && bracket) {
      e.preventDefault(); const up = bracket === 'up';
      arrange(e.shiftKey ? (up ? 'front' : 'back') : (up ? 'forward' : 'backward')); return;
    }
    if (mod && (key === '=' || key === '+')) { e.preventDefault(); zoomBy(ZOOM_STEP); return; }
    if (mod && key === '-') { e.preventDefault(); zoomBy(1 / ZOOM_STEP); return; }
    if (mod && key === '0') { e.preventDefault(); fit(); return; }
    if (mod && key === '1') { e.preventDefault(); zoomTo(1); return; }
    if (mod || e.altKey) return;
    if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) { setShortcutsOpen(true); return; }
    if (e.shiftKey && key === 'g') { if (!e.repeat) toggleGuides(); return; }
    if (key === 'p' && !e.shiftKey) { if (!e.repeat) togglePreview(); return; }
    const toolKey = TOOLS.find(x => x.key.toLowerCase() === key && !e.shiftKey);
    if (toolKey) { setTool(toolKey.id); return; }
    if (e.key === 'Enter' && tool === 'crop' && !t?.closest('button')) { e.preventDefault(); exitCrop(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteZones(); return; }
    if (e.code === 'Space') {
      // Leave Space alone on buttons reached with the keyboard so they still activate. A clicked button
      // keeps focus too, and browsers show it as :focus-visible from the first key press, so that can't tell them apart.
      if (t?.closest('button, a') && !pressedLast.current) return;
      e.preventDefault(); if (image) { spaceHeld.current = true; setSpacePan(true); } return;
    }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const dir = arrows[e.key];
    if (dir && image) {
      e.preventDefault();
      if (selected.length) { const step = e.shiftKey ? 10 : 1; nudge(dir[0] * step, dir[1] * step); }
      else panBy(-dir[0] * 50, -dir[1] * 50);
    }
  }

  useEffect(() => { handlers.current = { key: onKey, open: openFile }; });
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => handlers.current?.key(e);
    const release = () => { spaceHeld.current = false; setSpacePan(false); };
    const keyup = (e: KeyboardEvent) => { if (e.code === 'Space') release(); };
    const visibility = () => { if (document.hidden) release(); };
    const paste = (e: ClipboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return;
      const file = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/'));
      if (file) { e.preventDefault(); handlers.current?.open(file); }
    };
    const blockDrop = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const press = () => { pressedLast.current = true; if (arrowHold.current) arrowHold.current = 'held'; };
    const keyFirst = (e: KeyboardEvent) => {
      if (e.key === 'Tab') pressedLast.current = false;
      if (!e.key.startsWith('Arrow')) arrowHold.current = null;
      else if (!e.repeat || !arrowHold.current) arrowHold.current = 'held';
    };
    const keyLast = () => { arrowHold.current = null; };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', keyFirst, true);
    window.addEventListener('keyup', keyLast, true);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', release);
    window.addEventListener('blur', keyLast);
    window.addEventListener('paste', paste);
    window.addEventListener('dragover', blockDrop);
    window.addEventListener('drop', blockDrop);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', keyFirst, true);
      window.removeEventListener('keyup', keyLast, true);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', release);
      window.removeEventListener('blur', keyLast);
      window.removeEventListener('paste', paste);
      window.removeEventListener('dragover', blockDrop);
      window.removeEventListener('drop', blockDrop);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  // Scroll pans; Ctrl/⌘ + scroll or trackpad pinch zooms at the pointer.
  useEffect(() => {
    const v = viewportRef.current; if (!v || !image) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (gesture.current) return;
      autoFit.current = false;
      if (e.ctrlKey || e.metaKey) {
        const rect = v.getBoundingClientRect(), cx = e.clientX - rect.left, cy = e.clientY - rect.top;
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
        setView(view => zoomAt(view, view.zoom * factor, cx, cy));
      } else {
        const scale = e.deltaMode === 1 ? 16 : 1;
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        setView(view => ({ ...view, x: view.x - dx * scale, y: view.y - dy * scale }));
      }
    };
    v.addEventListener('wheel', wheel, { passive: false });
    return () => v.removeEventListener('wheel', wheel);
  }, [image]);

  const cursor = !image ? 'cursor-default'
    : dragging === 'pan' ? 'cursor-grabbing'
    : spacePan || tool === 'pan' || previewMode ? 'cursor-grab'
    : dragging === 'move' || dragging === 'crop-move' ? 'cursor-move'
    : isDrawTool(tool) || tool === 'eyedropper' || tool === 'crop' ? 'cursor-crosshair'
    : 'cursor-default';
  const showHandles = selected.length === 1 && tool !== 'pan' && tool !== 'eyedropper' && !cropping && !spacePan && dragging !== 'create';
  // Outside the crop is hidden unless the crop tool is active.
  const stageClip = image && crop && !cropping
    ? `inset(${crop.y * zoom}px ${(image.width - crop.x - crop.w) * zoom}px ${(image.height - crop.y - crop.h) * zoom}px ${crop.x * zoom}px)` : undefined;
  const overlays = preview ? [...zones, preview] : zones;
  const showBlurPanel = selectedZones.length ? selectedBlurs.length > 0 : tool === 'blur' || tool === 'select';
  const eyedropperButton = (target: PickTarget) => <Button variant="ghost" size="icon" aria-label="Pick colour from image" tip="Eyedropper (I)"
    aria-pressed={tool === 'eyedropper' && pickTarget === target} onClick={() => tool === 'eyedropper' && pickTarget === target ? exitEyedropper() : setTool('eyedropper', target)}><Pipette /></Button>;

  return <div
    className="flex min-h-dvh flex-col lg:h-dvh"
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = locked ? 'none' : 'copy'; setDropActive(true); } }}
    onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDropActive(false); }}
    onDrop={e => {
      e.preventDefault(); setDropActive(false);
      if (locked) return;
      // Reordering the Zones list ends in a drop too, and that carries no files.
      if (!e.dataTransfer.types.includes('Files')) return;
      const files = [...e.dataTransfer.files];
      if (files.length !== 1) { showError('Drop one image at a time.'); return; }
      pointerEnd(true); void openFile(files[0]);
    }}
  >
    <input ref={fileRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden="true"
      onChange={e => { void openFile(e.target.files?.[0]); e.target.value = ''; }} />

    <header className="flex h-10 shrink-0 items-center gap-3 border-b bg-panel pr-2 pl-3">
      <h1 className="text-[13px] font-semibold">Blur Studio</h1>
      {image && <p className="min-w-0 truncate text-muted-foreground">
        {image.name}<span className="ml-2 font-mono text-[11px]">{cropRect?.w}×{cropRect?.h}</span>
      </p>}
      <div className="ml-auto flex items-center gap-0.5">
        <Button variant="ghost" size="icon" aria-label="Undo" tip={`Undo (${MOD}+Z)`} disabled={!past.length || locked} onClick={undo}><Undo2 /></Button>
        <Button variant="ghost" size="icon" aria-label="Redo" tip={`Redo (${MOD}+Shift+Z)`} disabled={!future.length || locked} onClick={redo}><Redo2 /></Button>
        <Button variant="ghost" size="icon" aria-label="Preview" aria-pressed={previewMode} tip="Preview (P)" disabled={!image}
          className="aria-pressed:bg-primary aria-pressed:text-primary-foreground" onClick={togglePreview}><Eye /></Button>
        <Button variant="ghost" size="icon" aria-label="Keyboard shortcuts" tip="Shortcuts (?)" onClick={() => setShortcutsOpen(true)}><Keyboard /></Button>
        <span className="mx-1.5 h-4 w-px bg-border" />
        <Button variant="outline" disabled={locked} onClick={() => fileRef.current?.click()}>{busy ? 'Opening…' : 'Open'}</Button>
        <Button variant="outline" className="ml-1 min-w-[4.25rem]" disabled={!canExport} tip={`Copy image (${MOD}+Shift+C)`} tipSide="bottom-end"
          onClick={() => void copyPng()}>{copied ? 'Copied' : 'Copy'}</Button>
        <Button className="ml-1" disabled={!canExport} onClick={openExport}>{exporting && !copied ? 'Exporting…' : 'Export PNG'}</Button>
      </div>
    </header>

    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <nav aria-label="Tools" className="flex shrink-0 gap-0.5 overflow-x-auto border-b bg-panel p-1 lg:flex-col lg:overflow-visible lg:border-r lg:border-b-0">
        {TOOLS.map(({ id, label, key, Icon, divider }) => <div key={id} className="contents">
          {divider && <span className="mx-0.5 w-px shrink-0 self-stretch bg-border lg:mx-0 lg:my-0.5 lg:h-px lg:w-auto" />}
          <Button variant="tool" size="icon" aria-label={label} aria-pressed={tool === id} tip={`${label} (${key})`} tipSide="right"
            disabled={!image || locked || (id === 'eyedropper' && !canPick)} onClick={() => setTool(id)}><Icon /></Button>
        </div>)}
        <span className="mx-0.5 w-px shrink-0 self-stretch bg-border lg:mx-0 lg:my-0.5 lg:h-px lg:w-auto" />
        <Button variant="ghost" size="icon" aria-label="Snapping" aria-pressed={smartGuides} tip="Snapping (Shift+G)" tipSide="right" onClick={toggleGuides}
          className="text-muted-foreground aria-pressed:bg-transparent aria-pressed:text-primary"><Magnet /></Button>
      </nav>

      <section aria-label="Canvas" className="relative flex min-h-[65dvh] min-w-0 flex-1 flex-col lg:min-h-0">
        <div ref={viewportRef} role="region" aria-label="Image" tabIndex={image ? 0 : -1} aria-busy={locked}
          className={cn('relative flex-1 touch-none overflow-hidden bg-canvas outline-none select-none', cursor)}
          onPointerDownCapture={commitTyping} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerLeave={() => setHover(null)}
          onPointerUp={() => pointerEnd()} onPointerCancel={() => pointerEnd(true)} onLostPointerCapture={() => pointerEnd(true)}>
          {image ? <div className={cn('checker absolute', !stageClip && 'outline outline-black/10')}
            style={{ left: view.x, top: view.y, width: image.width * zoom, height: image.height * zoom, clipPath: stageClip }}>
            <div className="absolute top-0 left-0 origin-top-left" style={{ width: image.width, height: image.height, transform: `scale(${zoom})`, '--z': 1 / zoom } as CSSProperties}>
              <ZoneCanvas image={image} zones={held ?? zones} outputRef={outputRef} onError={reportProcessingError} pixelated={zoom >= 2} />
              {!previewMode && !cropping && <div className="absolute inset-0" aria-hidden="true">
                {selectedZones.filter(z => z.kind === 'lift' && (z.sx !== z.x || z.sy !== z.y)).map(z =>
                  <div key={`src-${z.id}`} className="zone-source pointer-events-none absolute" style={{ left: z.sx, top: z.sy, width: z.w, height: z.h, ...shapeCss(z) }} />)}
                {overlays.map(z => {
                  const isSelected = selected.includes(z.id), isPreview = z.id === 'preview';
                  return <div key={z.id} data-selected={isSelected} data-preview={isPreview} className="zone pointer-events-none absolute"
                    style={{ left: z.x, top: z.y, width: z.w, height: z.h, ...shapeCss(z), ...(isPreview && z.kind !== 'blur' ? previewCss(z) : {}) }}>
                    {showHandles && isSelected && resizeHandles.map(h => <span key={h.id} data-resize={h.id} className="zone-handle pointer-events-auto"
                      style={{ left: `${h.x * 100}%`, top: `${h.y * 100}%`, cursor: h.cursor }} />)}
                    {(isPreview || (isSelected && dragging === 'resize')) && <span className="zone-size">{Math.round(z.w)} × {Math.round(z.h)}</span>}
                  </div>;
                })}
              </div>}
              {!previewMode && smartGuides && guides.length > 0 && <svg className="pointer-events-none absolute inset-0" width={image.width} height={image.height} viewBox={`0 0 ${image.width} ${image.height}`} aria-hidden="true">
                {guides.map(g => <line key={`${g.axis}-${g.value}`} className="guide-line" vectorEffect="non-scaling-stroke"
                  x1={g.axis === 'x' ? g.value : 0} y1={g.axis === 'y' ? g.value : 0} x2={g.axis === 'x' ? g.value : image.width} y2={g.axis === 'y' ? g.value : image.height} />)}
              </svg>}
              {cropping && cropRect && <div className="crop-box pointer-events-none absolute" aria-hidden="true"
                style={{ left: cropRect.x, top: cropRect.y, width: cropRect.w, height: cropRect.h }}>
                <span className="crop-thirds-v" /><span className="crop-thirds-h" />
                {dragging?.startsWith('crop') !== true && resizeHandles.map(h => <span key={h.id} data-crop-resize={h.id} className="zone-handle pointer-events-auto"
                  style={{ left: `${h.x * 100}%`, top: `${h.y * 100}%`, cursor: h.cursor }} />)}
                {dragging?.startsWith('crop') && <span className="zone-size">{Math.round(cropRect.w)} × {Math.round(cropRect.h)}</span>}
              </div>}
            </div>
          </div> : <div className="absolute inset-0 grid place-items-center">
            <Button variant="outline" className="h-8 px-4" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? 'Opening…' : 'Open image…'}</Button>
          </div>}
          {hover && <div className="pointer-events-none absolute z-10 flex items-center gap-1.5 rounded-[3px] border bg-panel py-0.5 pr-1.5 pl-0.5 font-mono text-[11px]"
            style={{ left: hover.x + 14, top: hover.y + 14 }} aria-hidden="true">
            <span className="size-4 rounded-[2px] border border-black/15" style={{ background: hover.color }} />{hover.color}
          </div>}
          {dropActive && <div className="pointer-events-none absolute inset-2 border-2 border-dashed border-primary" aria-hidden="true" />}
        </div>
        <footer className="flex h-8 shrink-0 items-center gap-0.5 border-t bg-panel px-2 text-xs">
          <span className="font-mono text-[11px] text-muted-foreground">{guides.map(g => `${g.axis.toUpperCase()} ${Math.round(g.value)}`).join('  ')}</span>
          <div className="ml-auto flex items-center gap-0.5">
            <Button variant="ghost" size="icon-sm" aria-label="Zoom out" tip={`Zoom out (${MOD}+−)`} tipSide="top" disabled={!image} onClick={() => zoomBy(1 / ZOOM_STEP)}><Minus /></Button>
            <Button variant="ghost" size="sm" className="w-12 font-mono text-[11px] font-normal tabular-nums" aria-label="Zoom to 100%" tip={`Actual size (${MOD}+1)`} tipSide="top" disabled={!image} onClick={() => zoomTo(1)}>
              {image ? `${Math.round(zoom * 100)}%` : '–'}
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Zoom in" tip={`Zoom in (${MOD}+=)`} tipSide="top" disabled={!image} onClick={() => zoomBy(ZOOM_STEP)}><Plus /></Button>
            <Button variant="ghost" size="sm" tip={`Fit (${MOD}+0)`} tipSide="top" disabled={!image} onClick={fit}>Fit</Button>
          </div>
        </footer>
      </section>

      <aside aria-label="Properties" className="flex w-full shrink-0 flex-col border-t bg-panel lg:w-64 lg:overflow-x-hidden lg:overflow-y-auto lg:border-t-0 lg:border-l">
        {tool === 'crop' && cropRect && <Panel title="Crop" action={<Button variant="ghost" size="sm" disabled={!crop} onClick={resetCrop}>Reset</Button>}>
          <div className="grid grid-cols-2 gap-1.5">
            {(['x', 'y', 'w', 'h'] as const).map(f => <NumberField key={f} label={f.toUpperCase()} aria-label={`Crop ${{ x: 'X', y: 'Y', w: 'width', h: 'height' }[f]}`}
              value={cropRect[f]} onCommit={v => setCropField(f, v)} />)}
          </div>
          <Button variant="outline" size="sm" className="mt-3 w-full" onClick={exitCrop}>Done</Button>
        </Panel>}

        {tool !== 'crop' && showBlurPanel && <Panel title="Blur">
          <div className="flex items-center gap-2.5">
            <Slider aria-label="Blur radius" value={[blurValue]} min={1} max={50} step={1} disabled={!image || exporting}
              onKeyDownCapture={() => { sliderKeyed.current = true; }} onPointerMoveCapture={() => { sliderKeyed.current = false; }}
              onPointerDownCapture={e => { sliderKeyed.current = false; commitTyping(e); }}
              // A drag is recorded when it ends. A key press is a whole change, and the slider reports its end before the change itself.
              onValueChange={([v]) => { const drag = !sliderKeyed.current; if (drag) pendingBefore.current ??= snapshot(); updateBlur(v, drag); }}
              // The slider reports no commit when it ends where it started, so the end of the press is recorded too.
              onValueCommit={flushPending} onLostPointerCapture={flushPending} />
            <NumberField aria-label="Blur radius in pixels" className="w-16 shrink-0" suffix="px" value={blurValue} disabled={!image || exporting}
              onCommit={v => updateBlur(v)} />
          </div>
          {!selectedZones.length && <Button variant="outline" size="sm" className="mt-3 w-full" disabled={!image || locked} onClick={() => addZone('blur', true)}>Blur whole image</Button>}
        </Panel>}

        {tool !== 'crop' && fillZone && <Panel title="Fill" action={strokeTargets.length === fillTargets.length && (fillZone.fill
          ? <Button variant="ghost" size="icon-sm" aria-label="Remove fill" tip="Remove fill" tipSide="left" onClick={() => toggleFill(false)}><Minus /></Button>
          : <Button variant="ghost" size="icon-sm" aria-label="Add fill" tip="Add fill" tipSide="left" onClick={() => toggleFill(true)}><Plus /></Button>)}>
          {fillZone.fill && <div className="flex items-center gap-1.5">
            <ColorInput label="Fill colour" value={fillZone.fill} onLive={c => setColor('fill', c, true)} onCommit={c => setColor('fill', c)} onDone={flushPending} />
            {eyedropperButton('fill')}
            <Button variant="ghost" size="sm" aria-pressed={fillTargets.every(z => z.auto || !z.fill)} tip="Match surrounding pixels" tipSide="bottom-end" onClick={setAutoFill}>Auto</Button>
          </div>}
        </Panel>}

        {tool !== 'crop' && strokeZone && <Panel title="Outline" action={strokeZone.stroke
          ? <Button variant="ghost" size="icon-sm" aria-label="Remove outline" tip="Remove outline" tipSide="left" onClick={() => toggleStroke(false)}><Minus /></Button>
          : <Button variant="ghost" size="icon-sm" aria-label="Add outline" tip="Add outline" tipSide="left" onClick={() => toggleStroke(true)}><Plus /></Button>}>
          {strokeZone.stroke && <div className="flex items-center gap-1.5">
            <ColorInput label="Outline colour" value={strokeZone.stroke} onLive={c => setColor('stroke', c, true)} onCommit={c => setColor('stroke', c)} onDone={flushPending} />
            {eyedropperButton('stroke')}
            <NumberField aria-label="Outline width" className="w-14 shrink-0" suffix="px" value={strokeZone.strokeWidth} onCommit={setStrokeWidth} />
          </div>}
        </Panel>}

        {tool !== 'crop' && shapeZone && <Panel title="Shape">
          <div className="flex items-center gap-1.5">
            <div className="flex rounded-[3px] border border-input p-px" role="group" aria-label="Shape">
              <Button variant="ghost" size="icon-sm" aria-label="Rectangle" aria-pressed={shapeZone.shape === 'rect'} onClick={() => setShape('rect')}><Square /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Ellipse" aria-pressed={shapeZone.shape === 'ellipse'} onClick={() => setShape('ellipse')}><Circle /></Button>
            </div>
            <NumberField label={<RadiusIcon />} aria-label="Corner radius" className="flex-1" suffix="px" value={shapeZone.radius}
              disabled={shapeZone.shape === 'ellipse'} onCommit={setRadius} />
          </div>
        </Panel>}

        {tool !== 'crop' && active && selected.length === 1 && <Panel title="Position">
          <div className="grid grid-cols-2 gap-1.5">
            {(['x', 'y', 'w', 'h'] as const).map(f => <NumberField key={f} label={f.toUpperCase()} aria-label={{ x: 'X', y: 'Y', w: 'Width', h: 'Height' }[f]}
              value={active[f]} disabled={exporting} onCommit={v => setGeometry(f, v)} />)}
          </div>
        </Panel>}

        <Panel title="Zones" className="lg:flex-1" action={(() => {
          const kind: DrawTool = isDrawTool(tool) ? tool : 'blur';
          const canArrange = selected.length > 0 && zones.length > 1 && !locked;
          return <div className="flex items-center">
            {canArrange && <>
              <Button variant="ghost" size="icon-sm" aria-label="Bring to front" tip={`Bring to front (${MOD} Shift ])`} tipSide="bottom-end" onClick={() => arrange('front')}><ArrowUpToLine /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Bring forward" tip={`Bring forward (${MOD} ])`} tipSide="bottom-end" onClick={() => arrange('forward')}><ArrowUp /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Send backward" tip={`Send backward (${MOD} [)`} tipSide="bottom-end" onClick={() => arrange('backward')}><ArrowDown /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Send to back" tip={`Send to back (${MOD} Shift [)`} tipSide="bottom-end" onClick={() => arrange('back')}><ArrowDownToLine /></Button>
              <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
            </>}
            <Button variant="ghost" size="icon-sm" aria-label={`Add ${TOOL_NAME[kind].toLowerCase()}`} tip={`Add ${TOOL_NAME[kind].toLowerCase()}`} tipSide="left"
              disabled={!image || locked} onClick={() => addZone(kind)}><Plus /></Button>
          </div>;
        })()}>
          {zones.length > 0 && <ul className="-mx-2" aria-label="Zones (top first)"
            onDragOver={e => { if (listDrag) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setListDrag(d => d && { ...d, gap: null }); }}
            onDrop={e => { if (!listDrag) return; e.preventDefault(); if (listDrag.gap !== null) dropInList(listDrag.id, listDrag.gap); setListDrag(null); }}>
            {[...zones].reverse().map((z, row) => {
              const isSelected = selected.includes(z.id);
              // Gaps either side of the dragged row wouldn't move it, so they show no indicator.
              const dragRow = listDrag ? zones.length - 1 - zones.findIndex(d => d.id === listDrag.id) : -1;
              const gap = listDrag?.gap ?? null, useful = gap !== null && gap !== dragRow && gap !== dragRow + 1;
              const gapAbove = useful && gap === row, gapBelow = useful && gap === row + 1 && row === zones.length - 1;
              return <li key={z.id} draggable={!locked && renaming !== z.id}
                onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', z.name); setListDrag({ id: z.id, gap: null }); }}
                onDragEnd={() => setListDrag(null)}
                onDragOver={e => {
                  if (!listDrag) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const gap = e.clientY < r.top + r.height / 2 ? row : row + 1;
                  if (gap !== listDrag.gap) setListDrag({ ...listDrag, gap });
                }}
                className={cn('group relative flex items-center rounded-[3px]', isSelected ? 'bg-primary/15' : 'hover:bg-accent', listDrag?.id === z.id && 'opacity-50')}>
                {(gapAbove || gapBelow) && <span aria-hidden="true" className={cn('pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-primary', gapAbove ? '-top-px' : '-bottom-px')} />}
                {renaming === z.id ? <div className="flex h-7 min-w-0 flex-1 items-center gap-2 pl-2">
                  <ZoneIcon zone={z} />
                  <NameInput value={z.name} onDone={name => { setRenaming(null); if (name && name !== z.name) commit(zones.map(d => d.id === z.id ? { ...d, name } : d)); }} />
                </div> : <button type="button" aria-pressed={isSelected} className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[3px] pl-2 text-left outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  onClick={e => selectFromList(z.id, e.shiftKey || e.ctrlKey || e.metaKey)} onDoubleClick={() => { setSelected([z.id]); setRenaming(z.id); }}>
                  <ZoneIcon zone={z} />
                  <span className="min-w-0 flex-1 truncate">{z.name}</span>
                  <span className="pr-1 font-mono text-[11px] text-muted-foreground">{z.kind === 'blur' ? z.blur : z.kind === 'shape' && z.fill ? z.fill.slice(1) : ''}</span>
                </button>}
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${z.name}`} onClick={() => deleteZones([z.id])}
                  className={cn('mr-0.5', !isSelected && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}><Trash2 /></Button>
              </li>;
            })}
          </ul>}
        </Panel>
      </aside>
    </div>

    <div className="pointer-events-none fixed inset-x-0 bottom-11 z-40 flex justify-center px-4">
      {error && <div key={error.id} role="alert" className="pointer-events-auto flex max-w-md items-center gap-3 rounded-[4px] border border-destructive/50 bg-panel py-1.5 pr-1.5 pl-3 shadow-[0_4px_12px_rgb(0_0_0/0.12)]">
        <span>{error.text}</span>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setError(null)}><X /></Button>
      </div>}
    </div>
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>

    <Dialog open={exportName !== null} onOpenChange={open => { if (!open) setExportName(null); }}>
      <DialogContent aria-describedby={undefined} className="max-w-sm p-5">
        <DialogTitle className="mb-4 text-sm font-semibold">Name this file</DialogTitle>
        <form onSubmit={e => { e.preventDefault(); if (exportName !== null) void exportPng(exportName); }}>
          <label className="field flex h-8 items-center gap-1 px-2">
            <input aria-label="File name" autoFocus spellCheck={false} autoComplete="off" className="w-full min-w-0 bg-transparent outline-none"
              value={exportName ?? ''} onChange={e => setExportName(e.target.value)} onFocus={e => e.target.select()} />
            <span className="text-muted-foreground">.png</span>
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setExportName(null)}>Cancel</Button>
            <Button type="submit">Export</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={reveal !== null} onOpenChange={open => { if (!open) setReveal(null); }}>
      <DialogContent aria-describedby="reveal-text" className="max-w-sm p-5">
        <DialogTitle className="mb-4 text-sm font-semibold">{reveal?.what === 'cropped' ? 'Show cropped-out content?' : 'Show hidden content?'}</DialogTitle>
        <p id="reveal-text">Moved areas always use the original image, so this change brings back something you’ve {reveal?.what === 'cropped' ? 'cropped out' : 'hidden'}. It will be visible again here and in the export.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setReveal(null)}>Cancel</Button>
          <Button onClick={() => { if (reveal) apply(reveal.next, reveal.before, reveal.select); setReveal(null); }}>Show it</Button>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog open={shortcutsOpen}onOpenChange={open => { setShortcutsOpen(open); spaceHeld.current = false; setSpacePan(false); pointerEnd(true); }}>
      <DialogContent aria-describedby={undefined} className="p-5">
        <DialogTitle className="mb-4 text-sm font-semibold">Keyboard shortcuts</DialogTitle>
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {SHORTCUTS.map(([group, rows]) => <section key={group}>
            <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">{group}</h3>
            <dl>{rows.map(([label, keys]) => <div key={label} className="flex items-center justify-between gap-4 py-1">
              <dt>{label}</dt><dd className="flex shrink-0 gap-1">{keys.split(' ').map(k => <kbd key={k} className="rounded-[3px] border bg-background px-1.5 font-mono text-[11px] leading-[18px]">{k.replace('Mod', MOD)}</kbd>)}</dd>
            </div>)}</dl>
          </section>)}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

const SHORTCUTS: [string, [string, string][]][] = [
  ['Tools', [['Select', 'V'], ['Crop', 'C'], ['Blur', 'B'], ['Fill', 'F'], ['Move area', 'M'], ['Rectangle', 'R'], ['Ellipse', 'O'], ['Eyedropper', 'I'], ['Hand', 'H'], ['Temporary hand', 'Space'], ['Square / circle', 'Shift Drag'], ['Move in a straight line', 'Shift Drag'],['Snapping', 'Shift G']]],
  ['Edit', [['Undo', 'Mod Z'], ['Redo', 'Mod Shift Z'], ['Select all', 'Mod A'], ['Duplicate', 'Mod D'], ['Rename', 'F2'],['Bring forward', 'Mod ]'], ['Send backward', 'Mod ['], ['Bring to front', 'Mod Shift ]'], ['Send to back', 'Mod Shift ['],['Delete', 'Del'], ['Nudge', '← → ↑ ↓'], ['Nudge 10 px', 'Shift ←'], ['Deselect', 'Esc']]],
  ['View', [['Preview', 'P'], ['Zoom in', 'Mod ='], ['Zoom out', 'Mod −'], ['Fit', 'Mod 0'], ['Actual size', 'Mod 1'], ['Zoom', 'Mod Scroll']]],
  ['File', [['Open', 'Mod O'], ['Export PNG', 'Mod S'], ['Copy image', 'Mod Shift C'], ['Paste image', 'Mod V']]],
];

function shapeCss(z: Zone): CSSProperties {
  return { borderRadius: z.shape === 'ellipse' ? '50%' : z.radius ? Math.min(z.radius, z.w / 2, z.h / 2) : undefined };
}
function previewCss(z: Zone): CSSProperties {
  return z.kind === 'lift' ? {} : { background: z.fill ?? undefined, border: z.stroke && z.strokeWidth ? `${z.strokeWidth}px solid ${z.stroke}` : undefined };
}

function ZoneIcon({ zone }: { zone: Zone }) {
  if (zone.kind === 'blur') return <SquareDashed className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
  if (zone.kind === 'lift') return <Move className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
  return <span aria-hidden="true" className={cn('size-3 shrink-0 border', zone.shape === 'ellipse' ? 'rounded-full' : 'rounded-[2px]')}
    style={{ background: zone.fill ?? 'transparent', borderColor: zone.stroke ?? 'rgb(0 0 0 / 0.2)' }} />;
}

/** Inline name editor. Enter or blur saves, Esc cancels. */
function NameInput({ value, onDone }: { value: string; onDone: (name: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  const done = useRef(false);
  const finish = (name: string | null) => { if (done.current) return; done.current = true; onDone(name); };
  return <input aria-label="Zone name" autoFocus spellCheck={false} autoComplete="off" maxLength={60}
    className="field h-6 min-w-0 flex-1 px-1.5 outline-none" value={draft}
    onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()}
    onBlur={() => finish(draft.trim() || null)}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(draft.trim() || null); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); }
    }} />;
}

function RadiusIcon() {
  return <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden="true"><path d="M1 9V5a4 4 0 0 1 4-4h4" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>;
}

function Panel({ title, action, className, children }: { title: string; action?: ReactNode; className?: string; children?: ReactNode }) {
  const id = useId();
  return <section aria-labelledby={id} className={cn('border-b px-3 pt-2 pb-3', className)}>
    <div className="flex h-6 items-center">
      <h2 id={id} className="text-xs font-semibold">{title}</h2>
      <div className="ml-auto -mr-1">{action}</div>
    </div>
    {children && <div className="mt-2">{children}</div>}
  </section>;
}

/** Swatch with the native picker plus a hex field. */
function ColorInput({ label, value, onLive, onCommit, onDone }: {
  label: string; value: string; onLive: (hex: string) => void; onCommit: (hex: string) => void; onDone: () => void;
}) {
  return <>
    <label className="field relative size-7 shrink-0 cursor-pointer overflow-hidden">
      <span className="absolute inset-[3px] rounded-[1px]" style={{ background: value }} />
      <input type="color" aria-label={label} className="absolute inset-0 cursor-pointer opacity-0" value={value}
        onChange={e => onLive(e.target.value)} onBlur={onDone} />
    </label>
    <HexField key={value} label={`${label} hex`} value={value} onCommit={onCommit} />
  </>;
}

function HexField({ label, value, onCommit }: { label: string; value: string; onCommit: (hex: string) => void }) {
  const [draft, setDraft] = useState(value.slice(1));
  const commit = () => {
    const hex = normalizeHex(draft);
    if (hex && hex !== value) onCommit(hex); else setDraft(value.slice(1));
  };
  return <label className="field flex h-7 min-w-0 flex-1 items-center gap-1 px-2">
    <span className="font-mono text-[11px] text-muted-foreground">#</span>
    <input aria-label={label} spellCheck={false} autoComplete="off" maxLength={7} value={draft}
      className="w-full min-w-0 bg-transparent font-mono text-xs uppercase outline-none"
      onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()} onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') setDraft(value.slice(1)); }} />
  </label>;
}
