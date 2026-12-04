# Architecture

IW4X Camo Studio is an Electron app written in TypeScript: React 19 + Zustand for the UI,
three.js for 3D, Tailwind CSS for styling, and electron-vite / Vite (Rolldown) for builds. There
are about 25 000 lines of source in three layers.

```
src/
  main/        Electron main process: windows, IPC, file access, game detection,
               OpenAssetTools runs, weapon indexer, installer, updater
  preload/     the only bridge: a typed `window.studio` API (contextBridge)
  renderer/    the UI (React), document engine, 2D canvas, 3D viewport, compute worker,
               creative/ (Quick Create and Creative Studio panels)
  shared/      pure TypeScript used by both sides and by the tests:
               formats (IWI, DDS, TGA, PNG, ZIP, GLB, sniffing), the document model and
               compositor, PSD import/export, projects and packs, generators, mesh/UV
               baking, texture export rules, game data parsers, attachment logic,
               design/ (designs, designer, palettes, logo and seam tools)
```

## Processes and security

- **Main process** is the only place with Node and file-system access.
- **Renderer** runs with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` and
  `webSecurity: true`, under a strict Content-Security-Policy (no remote content). New windows
  and navigation are refused, external links open in the browser, and all permission requests
  (camera, notifications…) are denied. DevTools are off in packaged builds.
- **IPC** is a fixed list of `ipcMain.handle` channels (`app:*`, `settings:*`, `game:*`,
  `files:*`, `autosave:*`, `history:*`, `install:*`, `library:*`, `update:*`). Arguments are
  validated in main.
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

- **Updater** (`main/updater.ts`): installed (NSIS) builds use electron-updater against the
  GitHub releases of the project, with `autoDownload` off (the user is asked) and the SHA-512
  from `latest.yml` checked before installing. Portable and development builds only read the
  latest release's version from the GitHub API and open the release page. Checks start 8 s after
  launch and repeat every 6 h while *Check for updates automatically* is on; `IW4CS_NO_UPDATE_CHECK`
  turns them off (the tests set it). No other network access is made.
- **One window per user-data folder**: a second start focuses the running window
  (`requestSingleInstanceLock`, scoped to the data folder so test runs can use their own).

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
  announces them once per animation frame. A structural edit compares a *render key* per channel
  (the layer tree without names, ids, lock, collapsed state and recipes; empty layers left out
  unless they are a clipping base) and recomposites only channels whose key changed; pixel patches
  (strokes, filters, their undo/redo) recomposite only their area. Pixel buffers in the document are
  never changed in place outside strokes and patches, so a changed picture always changes the key.
- **Session** (`engine/session.ts`): the document, its store, a selection, and undo history.
  History entries store document snapshots (immutable updates, never in-place mutation) plus
  pixel patches limited to the changed rectangle, with a memory budget.
- **Operations** (`engine/layerOps.ts`), **commands** (`engine/commands.ts`: one registry for
  menus, the palette and shortcuts), **import** (`engine/importers.ts`), **export** plan and
  encoding (`engine/exporter.ts`, `shared/export/textures.ts`).
- **Compute worker** (`workers/compute.worker.ts`): heavy jobs off the UI thread, namely pattern
  generation, IWI / DDS / PNG encoding (with mip chains), project serialisation and cross-weapon
  texture transfer.

## Designs and the creative layer (renderer)

Quick Create and Creative Studio do not have their own document format: they are a different set
of panels over the same `DocSession`.

- **Designs** (`shared/design/spec.ts`, `presets.ts`): a `DesignSpec` is a recipe: a base
  pattern (generator style, seed, palette, scale), an optional overlay pattern, finishes, and
  colours. `presets.ts` holds the 227 library designs. `engine/design.ts` turns a spec into one
  ordinary layer group (`Design: …`) with the recipe in `preserved.design`, so the creative
  panels can recolour or re-roll it while Advanced Studio sees normal layers.
- **Designer** (`shared/design/designer.ts`): rule-based variations (`designVariations`),
  *Surprise me* (`randomizeDesign` with locks and four levels), the mixer (`mixDesigns`) and
  recolouring. Deterministic for a given seed; no model, no network.
- **Colour** (`shared/design/color.ts`): palettes, harmonies, contrast, dominant colours of an
  image (used by *From a picture* and the reference image).
- **Image tools** (`shared/design/imageTools.ts`): logo background removal (border flood fill or
  global, with soft edges), trimming and size limits, the tile **seam report** (mean colour step
  across the wrap compared with the largest step between neighbouring columns/rows inside the tile:
  < 1.4 seamless, < 2.2 faint) and `makeSeamless` (cross-fade with the half-offset copy near the
  edges; used by the *Make seamless* filter and *Blend the edges*).
- **Panels** (`renderer/src/creative/`): `CreativeShell` (category rail, next-step bar),
  `QuickStart`, `DesignPanel`, `DesignerDialogs`, `ColorsPanel`, `Reference` (floating
  reference image; window state only), `PartsPanel`, `GraphicsPanel`, `TextPanel`,
  `FinishPanel`, `PreviewPanel` (camera presets, before/after, tile check), `BrushPanel`
  (Creative Studio) and `Tour` (the guided tour: rings a `data-testid` target and follows it).
- **Modes** (`state/workspace.ts`): `quick`, `creative`, `advanced`; `viewFor` picks the view
  layout when switching and `migrateWorkspace` maps the 0.1 workspace names.
- **Dialogs** (`renderer/src/dialogs/`): `ExportHub` (the compatibility check and the five
  intents), `Wardrobe` (install status, profiles stored as packs in the library, team brand
  kits), `PsdAssistant` (guesses kind and target from names, size and `@mask`, then sets the
  document target in one undoable step), `Updates`.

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

Zustand stores: `useApp` (screen, settings, dialogs, toasts, weapon index, workspace), `useDocs`
(open sessions), `useTools`, `useView` (3D view options), `useModel` (scene, model binding),
`useCreative` (creative panel state), `useReference` and `useTour`. Settings,
recent files, autosaves, version history and the template/palette library are persisted by main
under the user-data folder.

## Data folders

`%APPDATA%\IW4X Camo Studio\`: `settings.json`, `asset-cache/` (weapon database),
`autosave/`, `history/` (versions), `library/` (templates, *My graphics*, fonts,
wardrobe profiles), `installs/` and `backups/` (installer). Tests set `IW4CS_USER_DATA` to use a throwaway folder.

## Build and packaging

`electron-vite build` bundles main, preload and renderer into `out/`. Everything is bundled, so
the packaged app has no `node_modules`. `electron-builder` (see `electron-builder.yml`) produces a
per-user NSIS installer, a portable executable and the update feed (`latest.yml` with the
installer's SHA-512, plus a `.blockmap`). The docs and examples are packaged as resources. CI
(`.github/workflows/ci.yml`) typechecks, runs the unit tests, builds, runs the no-game end-to-end
tests, packages and checks that `latest.yml` exists. For a pushed `v*` tag, a second job attaches
the installer, portable exe, blockmap and `latest.yml` to the GitHub release, which is what
installed copies update from. Local builds never publish (`--publish never`).

## Tests

See [testing.md](testing.md).
