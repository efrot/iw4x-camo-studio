# IW4X Camo Studio

A desktop studio for making weapon camos for **IW4X / Call of Duty: Modern Warfare 2 (2009)**.
Paint or generate a camo, see it live on the real weapon model from your own game, then export it
or install it in one click. Every install can be undone.

![Editor with the M4A1 view model](docs/screenshots/26-real-model-generated.png)

## Download

Windows 10/11 x64. Get the latest build from the
[**Releases page**](https://github.com/efrot/iw4x-camo-studio/releases/latest):

- `IW4X-Camo-Studio-<version>-setup.exe`: installer (per user, no administrator rights)
- `IW4X-Camo-Studio-<version>-portable.exe`: run without installing

The builds are not code-signed, so Windows SmartScreen will warn the first time. Click
*More info → Run anyway*.

To use your game's weapons you need MW2 with IW4X installed, plus
[OpenAssetTools](https://github.com/Laupetin/OpenAssetTools)' `Unlinker.exe` (put it in the game
folder). It is used once to read the weapon models. Without them the app still works with a
generic model.

## What it does

- **Your game's weapons**: a weapon library built from your own installation (49 weapons and 8
  camo slots on a standard install, plus IW4X and mod weapons), with menu icons, camo slots and
  technical details.
- **Real 3D preview**: the actual view model with a shader that reproduces MW2's camo blend,
  normal and specular maps. It has compare-with-original, inspection modes (albedo, camo mask,
  UV, normals, wireframe), attachments exactly as the game's weapon files define them, and a
  static first-person framing.
- **Both kinds of camo**: camo tiles (`weapon_camo_*`, applied to every weapon with that slot)
  and full weapon textures (one weapon's colour map, with its camo mask and specular map).
- **A real layer editor**: groups, 26 blend modes, masks, clipping, adjustment layers, fill /
  text / shape / decal layers, layer effects, selections, brushes with pen pressure, and full
  undo history.
- **Paint directly on the 3D model**, project decals onto its surface, and select parts
  ("components": body, magazine, sight…) to paint only them.
- **21 procedural generators**: woodland, digital, tiger, multicam-style, hex, carbon fibre,
  Damascus, marble, topographic and more. Each generates editable colour layers, seamless for
  tiles or wrapped across the 3D surface.
- **PSD in and out with layers**, with a compatibility report for anything approximated.
  Your PSD is never overwritten.
- **Import anything**: PNG, JPEG, WebP, TIFF, TGA, DDS, IWI, PSD/PSB, ZIP/IWD and models
  (GLB, OBJ, FBX, XMODEL_EXPORT), detected by content.
- **Export** to IWD, IWI, ZIP, PNG, TGA, DDS, PSD with an export plan checked against the
  original game images (size, format, flags, mipmaps).
- **One-click install** into `userraw` or a mod, with conflict detection, backups, checksum
  verification and a camo manager that restores the originals.
- Showcase renders (PNG up to 4K, GIF and WebM turntables), camo packs to share
  (`.iw4camopack`), templates, cross-weapon adaptation, batch export, autosave, crash
  recovery, version history, a command palette (Ctrl+K), a beginner workspace and a guided wizard.

| | |
|---|---|
| ![Weapon library](docs/screenshots/23-weapon-library.png) | ![Camo slots](docs/screenshots/24-weapon-drawer.png) |
| ![Attachments](docs/screenshots/25b-attachments-acog-silencer.png) | ![Compare with original](docs/screenshots/27-compare.png) |
| ![Weapon texture](docs/screenshots/29-skin-real.png) | ![Beginner workspace](docs/screenshots/30-beginner-workspace.png) |
| ![Export plan](docs/screenshots/28-export-real.png) | ![Install verified](docs/screenshots/10-install-result.png) |

## Is it safe for my game?

- Original game files are **never modified**: no `main/*.iwd`, no FastFile, no executable.
  Nothing is injected into the game.
- Installs only add `.iwi` images to `userraw/images` or one archive in `mods/<mod>/`. Anything
  they replace is backed up first. **Tools → Installed camos** shows every install and removes it,
  restoring what was there before.
- No administrator rights needed. The app runs sandboxed (Electron context isolation + sandbox,
  strict CSP), and imported files are only ever treated as data.

## Not yet validated in game

The exported files match the game's own image format, names and flags, and installs are verified
byte for byte. **But nobody has yet checked the results inside a running game.** If you try it,
please report what you see. See [known limitations](docs/known-limitations.md).

## Documentation

- [User guide](docs/user-guide.md)
- [Installing camos into the game](docs/install-guide.md)
- [File formats and how MW2 applies camos](docs/formats.md)
- [PSD compatibility](docs/psd-compatibility.md)
- [Game asset extraction](docs/extraction.md)
- [Architecture](docs/architecture.md)
- [Testing](docs/testing.md)
- [Known limitations](docs/known-limitations.md)
- [Third-party licenses](docs/third-party-licenses.md)
- [Examples](examples/README.md)

## Build from source

Requires Node.js 22 or newer.

```powershell
npm ci
npm run dev          # run with hot reload
npm run build        # typecheck + production build
npm test             # unit and integration tests
npm run test:e2e     # build + Playwright end-to-end tests (Electron)
npm run dist         # Windows installer + portable exe in release/
npm run examples     # regenerate examples/
```

The tests that need a real game look for it at
`C:\SteamLibrary\steamapps\common\Call of Duty Modern Warfare 2` (set `IW4X_GAME_DIR` to change
it) and skip themselves when it is missing. They only read from the game folder. Install tests use
a throwaway folder.

## License

MIT, see [LICENSE](LICENSE). Third-party components are listed in
[docs/third-party-licenses.md](docs/third-party-licenses.md).

IW4X Camo Studio is a fan-made tool. It is not affiliated with or endorsed by Activision,
Infinity Ward or the IW4X team. Call of Duty and Modern Warfare are trademarks of Activision. No
game assets are included in this repository or in the builds.
