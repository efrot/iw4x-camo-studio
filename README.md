# IW4X Camo Studio

A desktop studio for making weapon camos and weapon skins for **IW4X / Call of Duty: Modern
Warfare 2 (2009)**. Pick a weapon, choose one of 227 designs, change the colours, add your logo
and gamertag, and put it in the game. No image editing skills needed. When you want more control,
the same work opens in a full layer editor. Every install can be undone.

![Quick Create on the Intervention](docs/screenshots/60-intervention-quick.png)

## Download

Windows 10/11 x64. Get the latest build from the
[**Releases page**](https://github.com/efrot/iw4x-camo-studio/releases/latest):

- `IW4X-Camo-Studio-<version>-setup.exe`: installer (per user, no administrator rights). It
  **updates itself**: the app checks GitHub for a newer release, asks before downloading, verifies
  the download's SHA-512 and installs it when you click *Restart and update* (or the next time you
  close the app). Turn this off under *Settings → Updates*.
- `IW4X-Camo-Studio-<version>-portable.exe`: run without installing. It cannot replace itself, so
  it tells you when a new version is out and opens the download page.

Version 0.1.0 had no updater: install 0.2.0 once by hand, later versions arrive automatically.

The builds are not code-signed, so Windows SmartScreen will warn the first time. Click
*More info → Run anyway*.

To use your game's weapons you need MW2 with IW4X installed, plus
[OpenAssetTools](https://github.com/Laupetin/OpenAssetTools)' `Unlinker.exe` (put it in the game
folder). It is used once to read the weapon models. Without them the app still works with a
stand-in rifle.

## Three ways to work, one project

| Mode | For | What you see |
|---|---|---|
| **Quick Create** | everyone | The 3D weapon and one column: Design, Colours, Parts, Graphics, Text, Finish, Preview. A one-minute tour shows the basics. |
| **Creative Studio** | more freedom | The same, plus painting and the layer list. |
| **Advanced Studio** | full control | Layers, masks, selections, filters, channels, generators, the flat texture beside the 3D view. |

Switching modes never converts, flattens or loses anything; undo history stays the same.

## What it does

- **Start fast**: a start page with your projects and weapons, *Start something new* (which weapon →
  camo or skin → design), *Surprise me*, and Ctrl+K with plain words ("make shiny", "add logo",
  "put camo in game").
- **227 designs** in six groups (Classic MW2, Military, Modern gaming, Premium & luxury,
  Streetwear, Nature & art), each fully editable, all seamless as camo tiles. A rule-based
  **designer** suggests eight variations from your choices; **Surprise me** randomises with locks
  and four levels; a **mixer** layers two designs.
- **Colours**: edit any colour, 42 curated palettes, palettes from one colour (complementary,
  triadic…), colours taken from a picture, and a **reference image** kept beside the weapon.
- **Parts** (weapon skins): colour the stock, magazine, scope and other parts separately, taken
  from the game model's own parts.
- **Graphics**: upload a logo with automatic background removal, or use one of 35 stickers.
  **Text**: 12 styles (stencil, jersey, esports, graffiti…), your gamertag remembered.
  **Team brand kits**: team colours, logo and member names, applied to one weapon, one copy per
  member, or several weapons at once.
- **Finish**: worn paint, scratches, rust, dirt, carbon and more are painted into the texture, so
  they show in the game. Matte and glossy change shine and need a weapon skin. Glow, reflections
  and animated effects are not offered, because a texture cannot make them.
- **Preview**: the real view model from your game with MW2's camo blend, eight camera angles,
  attachments as the game's weapon files define them, static first person, turntable,
  before/after and a tile seam check.
- **Put it in the game**: one dialog checks everything (*Ready*, *Attention needed* or *Cannot
  install yet*, each finding in plain words with a fix) and then installs, makes a file for
  friends (`.iw4camopack`), exports for other programs, saves a backup or takes a picture.
- **Wardrobe**: what the app has installed, with profiles you can switch between in one click.
- **PSD in and out with layers**: an assistant asks what the PSD is for (guessing from names, size
  and an `@mask` group) and a report lists anything approximated. Your PSD is never overwritten.
- The full layer editor of 0.1 is still there: 26 blend modes, masks, clipping, adjustment layers,
  painting on the 3D model, 47 procedural generators, IWD / IWI / DDS / TGA / PNG / PSD export,
  showcase renders, packs, templates, cross-weapon adaptation, autosave and crash recovery.

| | |
|---|---|
| ![Start page](docs/screenshots/40-start-page.png) | ![Smart designer](docs/screenshots/48-designer.png) |
| ![Put it in the game](docs/screenshots/61-export-hub-game.png) | ![Parts](docs/screenshots/62-parts.png) |
| ![Team weapons](docs/screenshots/64-team-weapons.png) | ![PSD assistant](docs/screenshots/65-psd-assistant.png) |
| ![Advanced Studio](docs/screenshots/26-real-model-generated.png) | ![Wardrobe](docs/screenshots/71-wardrobe.png) |

## Is it safe for my game?

- Original game files are **never modified**: no `main/*.iwd`, no FastFile, no executable.
  Nothing is injected into the game.
- Installs only add `.iwi` images to `userraw/images` or one archive in `mods/<mod>/`. Anything
  they replace is backed up first. The **Wardrobe** shows every install and removes it, restoring
  what was there before.
- No administrator rights needed. The app runs sandboxed (Electron context isolation + sandbox,
  strict CSP), and imported files are only ever treated as data: project files contain no code.

## Not yet validated in game

The exported files match the game's own image format, names and flags, and installs are verified
byte for byte. **But nobody has yet checked the results inside a running game.** If you try it,
please report what you see. See [known limitations](docs/known-limitations.md).

## Documentation

- [User guide](docs/user-guide.md)
- [Installing camos into the game](docs/install-guide.md)
- [Changelog](CHANGELOG.md)
- [Known limitations](docs/known-limitations.md)
- [File formats and how MW2 applies camos](docs/formats.md)
- [PSD compatibility](docs/psd-compatibility.md)
- [Game asset extraction](docs/extraction.md)
- [Architecture](docs/architecture.md)
- [Testing](docs/testing.md) and [performance](docs/performance.md)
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
npm run dist         # Windows installer + portable exe + update feed in release/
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
game assets are included in this repository or in the builds. Designs named "…-inspired" are
original patterns in a familiar style, not copies of game files.
