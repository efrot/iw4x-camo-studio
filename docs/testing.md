# Testing

Three layers of automated tests, plus what has **not** been tested.

## Unit and integration tests (Vitest), `npm test`

54 tests in `tests/unit/`:

| File | Covers |
|---|---|
| `codecs.test.ts` | DXT1/3/5 block codec (gradients, punch-through alpha, camo-mask alpha extremes). IWI v8 header layout, round trips, no-mip textures, rejection of bad input, and **decoding retail MW2 images**. DDS, TGA and PNG round trips, mip chains, content sniffing |
| `document.test.ts` | Compositor (W3C blend formulas, clipping, masks, fill and adjustment layers, isolated vs pass-through groups, transforms, effects, region rendering, curves), undo/redo pixel patches, project round trip, rejection of newer or unsafe projects, migrations, packs, decal rendering |
| `psd-generate.test.ts` | PSD round trip (groups, masks, clipping, blend modes, adjustments, channel groups), PSB, compatibility report. Every generator style is seamless, bounded and deterministic. Surface baking, 3D painting across UV seams, decal projection, texture transfer between models, colour-map export with the mask in alpha |
| `installer.test.ts` | userraw and mod-IWD installs into temporary folders: verification, backups of existing files, restore on uninstall, tamper detection, invalid payloads, unsafe mod names, IWD merging, override warnings |
| `attachments.test.ts` | Attachment visibility from the game's `hideTags` (base weapon, defined and derived combinations, bone descendants, broken hierarchies) |
| `indexer.test.ts` | Steam library parsing, install validation, and the **weapon database built from the real game** (weapons, camo slots, detail scales, materials, attachment variants, the model's attachment bones, the IWD image search path) |
| `examples.test.ts` | The shipped examples open with the app's loaders (projects, pack with valid IWIs, layered PSD) |

Tests that need the game read it from `IW4X_GAME_DIR` (default
`C:\SteamLibrary\steamapps\common\Call of Duty Modern Warfare 2`) and skip themselves when it is
missing, as on CI. They never write to the game folder.

## End-to-end tests (Playwright + Electron), `npm run test:e2e`

They launch the built app with a throwaway user-data folder and drive it like a user. Native
file dialogs are stubbed to return temporary paths. The screenshots in `docs/screenshots/` are
taken by these runs.

**`no-game.spec.ts`** (9 tests, runs everywhere): the first-launch wizard can be skipped, a
generic camo opens with a 3D preview, the generator creates layers, painting adds a history step,
the command palette runs commands, export writes an IWD (the test checks the ZIP and the IWI
header), saving and reopening keeps the layers, and install → verify → manager → uninstall runs
against a **fake game folder in the temp directory**, checking that the previous file is backed
up and restored. It also checks that no renderer error was logged.

**`game.spec.ts`** (8 tests, skipped without the game and `Unlinker.exe`): setup detects the real
installation and builds the weapon database. The M4A1 opens on its real view model with the Red
Tiger slot. Attachments switch as the weapon files define. A generated camo shows on the model
and compares with the original. The beginner workspace and a PNG showcase render work. The export
plan matches the original image (`weapon_camo_red_tiger`, 128×128 DXT1). The Intervention's
weapon texture opens. No renderer errors. It only **reads** the game folder.

## Latest results

Run on 2026-12-03, Windows 11, Node 26, Electron 45, with a Steam MW2 + IW4X installation:

```
Typecheck              clean (main + renderer projects)
Vitest                 7 files, 54 tests passed
Playwright (Electron)  17 tests passed (9 no-game, 8 real game) in 35 s
Build                  electron-vite build OK; electron-builder NSIS + portable OK
```

## CI

`.github/workflows/ci.yml` runs on `windows-latest`: `npm ci`, typecheck, Vitest, build,
Playwright (the game tests skip), and electron-builder. It uploads the e2e report, screenshots
and Windows builds as artifacts. Pushing a `v*` tag also attaches the builds to a GitHub release.

## Not tested

- **In game.** No exported or installed camo has been looked at inside a running MW2 / IW4X yet
  (see [known-limitations.md](known-limitations.md)).
- macOS and Linux.
- Real pen tablets (pen pressure is implemented through Pointer Events and was exercised only
  with mouse input).
- PSDs from every Photoshop version. The round trip is tested with files written by ag-psd and
  the app; files from Photoshop with unusual features may produce report entries not covered here.
