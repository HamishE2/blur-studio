# Blur Studio

Local image editor for hiding parts of an image with blur or fill zones. Images never leave the browser.

## Use
Open `Blur Studio.html` in a current Chrome or Edge. Everything (scripts, styles, fonts) is embedded.

- **Blur (B)** draws a blur zone.
- **Fill (F)** draws a solid zone that takes the colour of the surrounding pixels, so UI elements can be removed from screenshots without leaving a mark. The eyedropper takes the colour you see on screen, zones included. The matched colour keeps following the surroundings as the zone is moved or resized until it's set by hand with the eyedropper (I), the swatch or the hex field. **Auto** turns matching back on.
- **Move area (M)** selects part of the image; drag it to move it. The gap it leaves is filled with the surrounding colour (same Auto/eyedropper controls as Fill). Moved areas always take their content from the original image, and their gaps sit underneath every zone, so moved areas can overlap each other freely. If changing a moved area would bring back something hidden by a blur, a fill, an outline that covers it, or another moved area, or something that was cropped out, the editor asks before showing it.
- **Rectangle (R)** and **Ellipse (O)** draw shapes with a fill, an outline and corner radius. Hold Shift for a square or circle.
- **Crop (C)** draws the export area; drag inside to move it or use the handles to resize. Enter, Esc or **Done** finishes. The crop is non-destructive and can be changed or reset at any time.
- Zones are layers: the Zones list shows the top one first. Drag rows to reorder, or use the arrange buttons above the list: Bring forward (Ctrl ]), Send backward (Ctrl [), and add Shift for front/back.
- Double-click a zone in the Zones list (or press F2) to rename it.
- **Export PNG** (Ctrl S) asks for a file name. **Copy** (Ctrl Shift C) puts the edited image on the clipboard.
- With any drawing tool, dragging an already-selected zone moves it. Hold Shift while dragging to move in a straight line, horizontally or vertically.
- Every zone has an orange outline while editing. **Preview (P)** hides outlines and handles to show the image as it will export.
- Press `?` for shortcuts.

Limits: raster images up to 25 MB, 12 megapixels and 6,000 px per side, with up to 60 zones. Blur is not a guarantee of irreversible redaction; use a fill for sensitive content.

## Develop
Requires Node.js 20.19+ or 22.12+.

    npm install
    npm run dev           # dev server
    npm test              # tests
    npm run typecheck     # types
    npm run build:single  # rebuild Blur Studio.html

After `build:single`, copy `Blur Studio.html` to `docs/index.html` so the web version matches.

The tests in `tests` use Vitest and jsdom, with a Skia canvas (`@napi-rs/canvas`) so they can press, type and drag in the editor and then check real exported pixels. They don't replace a look in Chrome or Edge before a release.

## Files
- `src/pages/home.tsx`: editor
- `src/components/zone-canvas.tsx`: rendering and export
- `src/lib/sample.ts`: colour sampling for fills
- `src/lib/hidden-content.ts`, `src/lib/outline-cover.ts`: whether a moved area would bring back something hidden or cropped out
- `src/lib/alignment-guides.ts`, `src/lib/zone-geometry.ts`: snapping, resize handles, overlap selection
- `src/index.css`: theme

Third-party licences are in `THIRD-PARTY-LICENSES`.
