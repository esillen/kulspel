# Kulbana

Kulbana is a local-only collaborative marble game where players tilt an octagonal board with eight side buttons. Maps are authored as SVGs with semantic IDs and rendered in 3D with real lighting, shadows, and physics-driven holes.

## Stack

- TypeScript
- Electron
- Three.js
- Rapier physics
- Vite

## Install

```bash
npm install
```

## Run in development

```bash
npm run dev
```

## Build a desktop app folder

```bash
npm run build
```

This uses `electron-builder --dir`, which produces an unpacked app folder in `release/`.

## Controls

- Keyboard: `Q` top-left, `W` top, `E` top-right, `D` right, `C` bottom-right, `X` bottom, `Z` bottom-left, `A` left
- Reset marble: `R`
- Xbox controllers: D-pad plus face buttons and left bumper map to the eight sides

## SVG map format

Each map is a plain SVG under `public/maps/`. The sample files are layered and color-coded so they stay readable in a normal SVG editor. The parser currently understands these IDs:

- `start`
- `goal`
- `checkpoint-*`
- `hole-*`
- `edge-*` or `wall-*`

Recommended layer structure:

- `layer-board` for the visible octagon fill
- `layer-holes` for cutout holes
- `layer-edges` for visible wall strokes
- `layer-markers` for `start`, `goal`, and checkpoints

Supported shape types:

- `start`, `goal`, `checkpoint-*`, `hole-*`: `circle`, `ellipse`, `rect`
- `edge-*`, `wall-*`: `line`, `polyline`, `polygon`

Wall thickness can come from either `data-thickness` or `stroke-width`.

Example:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <circle id="start" cx="20" cy="20" r="4" />
  <circle id="goal" cx="80" cy="80" r="5" />
  <circle id="checkpoint-1" cx="50" cy="30" r="4" />
  <circle id="hole-1" cx="40" cy="40" r="6" />
  <line id="edge-1" x1="30" y1="30" x2="70" y2="30" data-thickness="3" />
</svg>
```

## Notes

- The board is always octagonal.
- The current physics are intentionally realistic-leaning: strong gravity, low bounce, and true fall-through holes.
- The board surface is one extruded octagonal mesh with true circular cutouts, and the collider is generated from that holed mesh so the marble falls through physically.
- The camera is now strict top-down to match a board-game view.
