# Architecture

IW4X Camo Studio is an Electron app written in TypeScript: React 19 + Zustand for the UI,
three.js for 3D, Tailwind CSS for styling, and electron-vite / Vite (Rolldown) for builds. There
are about 19 000 lines of source in three layers.

```
src/
  main/        Electron main process: windows, IPC, file access, game detection,
               OpenAssetTools runs, weapon indexer, installer
  preload/     the only bridge: a typed `window.studio` API (contextBridge)
  renderer/    the UI (React), document engine, 2D canvas, 3D viewport, compute worker
  shared/      pure TypeScript used by both sides and by the tests:
               formats (IWI, DDS, TGA, PNG, ZIP, GLB, sniffing), the document model and
               compositor, PSD import/export, projects and packs, generators, mesh/UV
               baking, texture export rules, game data parsers, attachment logic
```

## Processes and security

- **Main process** is the only place with Node and file-system access.
- **Renderer** runs with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` and
  `webSecurity: true`, under a strict Content-Security-Policy (no remote content). New windows
  and navigation are refused, external links open in the browser, and all permission requests
  (camera, notifications…) are denied. DevTools are off in packaged builds.
- **IPC** is a fixed list of `ipcMain.handle` channels (`app:*`, `settings:*`, `game:*`,
  `files:*`, `autosave:*`, `history:*`, `install:*`, `library:*`). Arguments are validated in
  main.
- **File access is by grant.** The renderer cannot name an arbitrary path. Reading or writing a
  path is allowed only if the user picked it in a native dialog or dropped it on the window in
  this session, or it is one of the recent projects or inside the app's own data folder.
  Library names (`library:*`) and doc pages (`app:openDocs`) are matched against strict
  patterns.
- **External tools**: OpenAssetTools `Unlinker.exe` is started with `spawn(exe, argv, {shell:false})`.
  Paths are validated and asset names allow-listed (see [extraction.md](extraction.md)).
- **Imported files are data.** Content is sniffed rather than trusted by extension. Archives go
  through `safeUnzip` (path-traversal, duplicate and size limits). Project JSON is sanitised field
  by field. Nothing from a file is ever executed.
- **Installer**: writes only `images/*.iwi` into `userraw/images` or one IWD in `mods/<mod>/`,
  checks every target path is inside those folders, and backs up and verifies every write (see
  [install-guide.md](install-guide.md)). It needs no administrator rights
  (`requestedExecutionLevel: asInvoker`).

## Game data pipeline (main)

`game/detect.ts` finds and validates installs (Steam `libraryfolders.vdf`, common folders).
`game/indexer.ts` runs the Unlinker per zone (cached by size and modification time), then parses
the string tables, weapon files, materials and GLB models into `index.json`: weapons, camo slots
with their detail images and scales, materials, attachments and per-variant `hideTags`, and which
weapons use each image. `game/iwdfs.ts` reads images on demand from IWDs and `userraw`, in the
game's search order.

## Document engine (renderer)

- **Model** (`shared/document/model.ts`): a document has a kind (`camo` tile or `skin`
  texture), a size, a target (weapon, slot, image names) and per-channel layer stacks (`color`,
  `mask`, `specular`, `gloss`). Layers: raster, group, adjustment, fill, text, shape, decal,
  procedural. Pixel data lives in a `PixelStore` keyed by buffer id, separate from the
  (serialisable) layer tree.
- **Compositor** (`shared/document/composite.ts`): float compositing with 26 blend modes,
  masks, clipping, group isolation and pass-through, adjustments and layer effects. It is
  **incremental**: `DocSession` tracks dirty rectangles and recomposites only those, then
  announces them once per animation frame.
- **Session** (`engine/session.ts`): the document, its store, a selection, and undo history.
  History entries store document snapshots (immutable updates, never in-place mutation) plus
  pixel patches limited to the changed rectangle, with a memory budget.
- **Operations** (`engine/layerOps.ts`), **commands** (`engine/commands.ts`: one registry for
  menus, the palette and shortcuts), **import** (`engine/importers.ts`), **export** plan and
  encoding (`engine/exporter.ts`, `shared/export/textures.ts`).
- **Compute worker** (`workers/compute.worker.ts`): heavy jobs off the UI thread, namely pattern
  generation, IWI / DDS / PNG encoding (with mip chains), project serialisation and cross-weapon
  texture transfer.

## 3D (renderer)

- `viewport/scene.ts`: three.js scene with on-demand rendering, orbit and first-person cameras,
  box-fit framing, picking (reports original face indices even when attachment triangles are
  filtered out), per-island highlighting, a depth tester for painting occlusion, the compare
  split, and offscreen renders for showcases.
- `viewport/iw4material.ts`: a ShaderMaterial reproducing IW4's camo blend, normal map
  decoding, specular/gloss and fresnel (see [formats.md](formats.md#how-the-game-applies-a-camo)).
- `state/model.ts`: binds a model to a document. It decides which meshes carry the document's
  texture, splits them into UV islands, labels islands by bone ("components") and bakes a
  texel → surface map (`shared/mesh/surface.ts`) used for 3D painting, decal projection,
  object-space generation and transfer between weapons.

## State

Zustand stores: `useApp` (screen, settings, dialogs, toasts, weapon index), `useDocs` (open
sessions), `useTools`, `useView` (3D view options), `useModel` (scene, model binding). Settings,
recent files, autosaves, version history and the template/palette library are persisted by main
under the user-data folder.

## Data folders

`%APPDATA%\IW4X Camo Studio\`: `settings.json`, `asset-cache/` (weapon database),
`autosave/`, `history/` (versions), `library/` (templates), `installs/` and `backups/`
(installer). Tests set `IW4CS_USER_DATA` to use a throwaway folder.

## Build and packaging

`electron-vite build` bundles main, preload and renderer into `out/`. Everything is bundled, so
the packaged app has no `node_modules`. `electron-builder` (see `electron-builder.yml`) produces a
per-user NSIS installer and a portable executable. The docs and examples are packaged as
resources. CI (`.github/workflows/ci.yml`) typechecks, runs the unit tests, builds, runs the
no-game end-to-end tests and packages.

## Tests

See [testing.md](testing.md).
