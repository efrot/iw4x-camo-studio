# Testing

Three layers of automated tests, plus what has **not** been tested.

## Unit and integration tests (Vitest), `npm test`

81 tests in `tests/unit/`:

| File | Covers |
|---|---|
| `codecs.test.ts` | DXT1/3/5 block codec (gradients, punch-through alpha, camo-mask alpha extremes). IWI v8 header layout, round trips, no-mip textures, rejection of bad input, and **decoding retail MW2 images**. DDS, TGA and PNG round trips, mip chains, content sniffing |
| `document.test.ts` | Compositor (W3C blend formulas, clipping, masks, fill and adjustment layers, isolated vs pass-through groups, transforms, effects, region rendering, curves), undo/redo pixel patches, project round trip, rejection of newer or unsafe projects, migrations, packs, decal rendering |
| `psd-generate.test.ts` | PSD round trip (groups, masks, clipping, blend modes, adjustments, channel groups), PSB, compatibility report. Every generator style is seamless, bounded and deterministic. Surface baking, 3D painting across UV seams, decal projection, texture transfer between models, colour-map export with the mask in alpha |
| `installer.test.ts` | userraw and mod-IWD installs into temporary folders: verification, backups of existing files, restore on uninstall, tamper detection, invalid payloads, unsafe mod names, IWD merging, override warnings |
| `attachments.test.ts` | Attachment visibility from the game's `hideTags` (base weapon, defined and derived combinations, bone descendants, broken hierarchies) |
| `indexer.test.ts` | Steam library parsing, install validation, and the **weapon database built from the real game** (weapons, camo slots, detail scales, materials, attachment variants, the model's attachment bones, the IWD image search path) |
| `examples.test.ts` | The shipped examples open with the app's loaders (projects, pack with valid IWIs, layered PSD) |
| `design.test.ts` | The design library (at least 200 distinct, valid, visible designs in every group), search, colour conversion and harmonies, palette mapping, dominant colours, finishes (bounded, seamless, amount), the smart designer (eight different, reproducible designs), *Surprise me* locks and levels, mixing, recolouring, rejection of malformed design data |
| `session-invalidation.test.ts` | The editor recomposites only what an edit changed: renaming, locking, collapsing and adding an empty layer redo nothing; strokes, filters and mask edits (and their undo/redo) redo only their area, placed by the layer or mask position; visibility, order, clipping and effects changes redo everything they affect; a slider preview that ends where it started leaves no preview picture behind. After every step the cached picture is compared with a full recomposite |
| `creative-tools.test.ts` | Logo background removal (border flood fill, enclosed holes, global mode), trimming and size limits, the tile seam check (an exactly repeating pattern and blocky digital camo pass; a gradient fails, and *Blend the edges* fixes it without touching the middle), **every library design is seamless as a camo tile**, the 0.1 → 0.2 workspace migration and view layouts |

Tests that need the game read it from `IW4X_GAME_DIR` (default
`C:\SteamLibrary\steamapps\common\Call of Duty Modern Warfare 2`) and skip themselves when it is
missing, as on CI. They never write to the game folder.

## End-to-end tests (Playwright + Electron), `npm run test:e2e`

They launch the built app with a throwaway user-data folder and drive it like a user. Native
file dialogs are stubbed to return temporary paths. The screenshots in `docs/screenshots/` are
taken by these runs.

Each suite runs with a throwaway user-data folder, with update checks turned off
(`IW4CS_NO_UPDATE_CHECK`). Run them with `TEMP`/`TMP` pointing to a neutral folder so screenshots
show no user name in paths.

**`quick-create.spec.ts`** (19 tests, runs everywhere, no game needed): the start page on first
launch; Quick Start puts a design on the stand-in rifle; the tour rings each control and moves on
when it is clicked; a curated palette recolours the design; a gamertag in a text style; a logo
with its background removed and a sticker; worn paint baked into the texture while *Matte/Glossy*
explain they need a skin; the smart designer suggests eight ideas; the mixer; *Surprise me* and
undo; camera angles and first person; the tile check and the reference image; switching modes
keeps every layer (scenario G); the command palette understands plain words; interface size
shortcuts; the update section without network access; **the start page and the editor fit
1280×720** (no control is cut off or overflows); crash recovery (scenario F); no renderer errors.

**`no-game.spec.ts`** (11 tests, runs everywhere): the first-launch wizard can be skipped, a
generic camo opens with a 3D preview, the generator creates layers, painting adds a history step,
the command palette runs commands, export writes an IWD (the test checks the ZIP and the IWI
header), saving and reopening keeps the layers, and install → verify → manager → uninstall runs
against a **fake game folder in the temp directory**, checking that the previous file is backed
up and restored. Scenario I installs through *Put it in the game*, saves a wardrobe profile,
removes the install and switches back to the profile. Scenario J opens a complex layered PSD
(2048², 31 pixel layers in 5 groups, masks, clipping, blend modes, adjustments), makes eight
edits, saves, reopens and checks that every layer is back in the same order; it records times and
memory (see [performance.md](performance.md)).
No renderer errors.

**`game.spec.ts`** (13 tests, skipped without the game and `Unlinker.exe`): setup detects the
real installation and builds the weapon database. The M4A1 opens on its real view model with its
camo slots; attachments switch as the weapon files define. A generated camo shows on the model in
Advanced Studio and compares with the original. The export plan matches the original image
(`weapon_camo_red_tiger`, 128×128 DXT1). Quick Create and a showcase render on the real model. The
Intervention's weapon texture opens with its camo mask. Scenarios A, B, C, D and E (below). No
renderer errors. It only **reads** the game folder; installs go to a throwaway folder.

### Scenarios from the 0.2 brief

| | Scenario | Where | What is checked |
|---|---|---|---|
| A | Complete beginner | `game.spec.ts` | Quick Start: Intervention → skin → a "…-inspired" design; gold palette; gamertag *GHOST_117*; *Put it in the game* is not "Cannot install yet"; the share pack contains `images/weapon_cheytac_new_col.iwi` |
| B | Photoshop template | `game.spec.ts` | A skin exported as layered PSD reopens; the PSD assistant guesses *Intervention*, *skin* and `weapon_cheytac_new_col` and applies them |
| C | Team branding | `game.spec.ts` | A brand kit "Night Owls" with three members makes three copies with the right names (*Text: NOVA*), then team weapons on the M4A1 and UMP45 |
| D | Existing camouflage | `game.spec.ts` | An IWD exported by the app opens as an archive and its IWI becomes a new document |
| E | Single parts | `game.spec.ts` | The Intervention's parts are listed from the game model and one gets its own colour (that only that part changes was checked by eye in the screenshot, not by the test) |
| F | Recovery | `quick-create.spec.ts` | Autosave at 15 s, the window is destroyed without saving, the next start offers the unsaved work and restores the design and the gamertag |
| G | Switching modes | `quick-create.spec.ts` | Quick → Creative → Advanced → Quick → Creative keeps the layer count, the design group, the logo and the number of history steps |
| H | No game installed | `quick-create.spec.ts`, `no-game.spec.ts` | Both suites run without a game folder (stand-in rifle, export, install into a fake folder) |
| I | Wardrobe | `no-game.spec.ts` | Install, profile, remove, switch back, files verified |
| J | Large project | `no-game.spec.ts` | A 2048² PSD with 31 pixel layers opens; hide, show, move, duplicate, new layer, brush stroke, undo, redo are timed; memory is recorded; after save and reopen the layer list is identical |

## Latest results

Run on 2026-12-04, Windows 11, Node 26, Electron 45, with a Steam MW2 + IW4X installation (read
only):

```
Typecheck              clean (main + renderer projects)
Vitest                 10 files, 81 tests passed
Playwright (Electron)  43 tests passed (19 Quick Create, 11 no-game, 13 real game) in 3.1 min
Build                  electron-vite build OK; electron-builder NSIS + portable + latest.yml OK
```

## CI

`.github/workflows/ci.yml` runs on `windows-latest`: `npm ci`, typecheck, Vitest, build,
Playwright (the game tests skip), electron-builder, and a check that the update feed
(`latest.yml` with a SHA-512) was written. It uploads the e2e report, screenshots and Windows
builds as artifacts. Pushing a `v*` tag also attaches the builds and `latest.yml` to a GitHub
release, which installed copies update from.

## Not tested

- **In game.** No exported or installed camo has been looked at inside a running MW2 / IW4X yet
  (see [known-limitations.md](known-limitations.md)).
- **The updater end to end.** The update feed is built and checked, and the app's update section is
  tested offline, but a real update from one published release to the next has not been run yet
  (0.2.0 is the first version with an updater).
- **4K screens.** Layout is tested at 1280×720 and the interface size at 80–150 %; 3840×2160 was
  not tested on a real 4K display.
- **Visual quality of every design on every weapon.** All 227 designs are tested to render and
  tile; screenshots were reviewed for a sample of weapons only.
- macOS and Linux.
- Real pen tablets (pen pressure is implemented through Pointer Events and was exercised only
  with mouse input).
- PSDs from every Photoshop version. The round trip is tested with files written by ag-psd and
  the app; files from Photoshop with unusual features may produce report entries not covered here.
