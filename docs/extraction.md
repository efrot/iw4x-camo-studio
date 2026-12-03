# Game asset extraction

IW4X Camo Studio does not ship any game asset. It builds its weapon database from **your own
installation**, once, and caches the result. This page explains what is read, how, and where it
is stored.

## What is needed

- The game folder: `main/` (IWD archives), `zone/english/*.ff` (FastFiles) and an executable
  (`iw4x.exe`, `iw4x.dll`, `iw4mp.exe` or `iw4x (mm).exe`).
- **OpenAssetTools `Unlinker.exe`** ([github.com/Laupetin/OpenAssetTools](https://github.com/Laupetin/OpenAssetTools),
  GPL-3.0). The app looks for it in the game folder, `<game>/OpenAssetTools/`, `<game>/oat/` and
  on `PATH`, or you can choose it in setup. It is only needed to (re)build the database.

Without either, the app still works with its generic preview model. Game images are still read
straight from the IWDs, so originals show up in comparisons and export plans whenever a game
folder is set.

## What is read

| Source | Read with | Used for |
|---|---|---|
| `zone/english/common_mp.ff` | Unlinker (`weapon`, `material`, `xmodel` assets, models as GLB) | weapon files, materials, view models |
| `zone/english/code_post_gfx_mp.ff` | Unlinker (`stringtable`) | `mp/statstable.csv` (classes, icons, attachments), `mp/camotable.csv` (camo slots) |
| `zone/english/localized_code_post_gfx_mp.ff` | Unlinker (`localize`) | weapon display names |
| `zone/iw4x/x86/patch/iw4x_patch_mp.ff` or `zone/patch/iw4x_patch_mp.ff` | Unlinker | IW4X's added weapons and data overrides |
| `mods/<name>/mod.ff` (if *Include mods* is on) | Unlinker | mod weapons |
| `main/*.iwd`, `main/iw4x/(x86/)*.iwd`, `userraw/`, `mods/<name>/*.iwd` | the app's own IWD reader | images (IWI), raw string-table overrides |

Images are never extracted in bulk. Each one is read from its IWD when it is shown, following the
game's search order, so the app always shows the image the game would load.

## How Unlinker is run

- As a **separate process** (`child_process.spawn` with an argument array, `shell: false`,
  hidden window). No command line is ever built as a string.
- Every path is checked first: it must be absolute, exist, and contain no quote, newline or NUL
  characters. Asset-type names must match `^[a-z_]+$`. The executable must be a file named
  `Unlinker.exe`.
- Arguments used: `-l <dependency zone>`, `--include-assets weapon,material,xmodel`,
  `--model-format GLB`, `-o <cache folder>`, `<zone file>`.
- Runs can be cancelled from the setup wizard. Progress is parsed from its output.

## The database

After extraction, the app:

1. Reads `statstable.csv` for each weapon's class, localisation key, menu icon and allowed
   attachments, and `camotable.csv` for the camo slots.
2. Reads each base weapon file (`<weapon>_mp`): `gunModel` … `gunModel9` (the camo view models),
   `worldModel*`, `hideTags`. It also reads the attachment variants (`<weapon>_<att>_mp`) for their
   `hideTags`.
3. Compares the materials of the plain view model with each camo view model. The materials that
   differ carry the camo, and their `detailMap` image and `detailScale` give the slot's tile and
   repeat count.
4. Resolves menu icons through their UI materials.
5. Records which weapons use each image, so the export plan can say what an image replacement
   affects.

The base game gives 49 weapons with 8 camo slots each. This was tested on a Steam MW2 install
with IW4X. Building it takes about 30 s and stores under 100 MB.

## Cache location

`%APPDATA%\IW4X Camo Studio\asset-cache\` (named `asset-cache` so it does not collide with
Chromium's own `Cache` folder on case-insensitive file systems):

```
asset-cache/
  index.json                    the weapon database
  zones/<zone>/                 Unlinker output per zone (+ .stamp: size, mtime, format version)
    model_export/*_lod0.glb     view models (other LODs and unused models are pruned)
    materials/…  weapons/…      material JSON, weapon files
    model_materials.json        material names per model
```

A zone is re-extracted only when its file changes (size or modification time) or the database
format changes. When the game updates, the library shows a *database is out of date* banner.
To force a full rebuild, close the app, delete the folder and run Tools → *Game setup* again.

## Legal note

Everything extracted stays on your computer, in the app's data folder. Projects, packs and
exports contain only what you made: your images and the game image *names* they replace. The
GitHub repository and the installer contain no game files.
