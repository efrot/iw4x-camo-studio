# Known limitations

An honest list of what IW4X Camo Studio does not do, does only approximately, or has not been
verified.

## Not validated in game

- **No exported or installed camo has been checked inside a running game yet.** Everything up to
  the game was tested: the IWI files are byte-compatible with retail files, names, formats and
  flags match the originals, and installs are verified by checksum. Whether the result looks right
  on every weapon in game still needs someone to start the game and look. Please report what you
  see.
- **userraw on the newer IW4X client.** Loose `userraw/images` loading was confirmed in the source
  of the x86 IW4X client. Whether the newer x64 IW4X ("mm") client loads `userraw` the same way
  was not verified. If installs to userraw don't show up, install into a mod instead.

## 3D preview

- **Lighting is an approximation.** The camo blend, normal map decoding, specular and fresnel
  follow the game's shaders, but in game, lighting comes from each map's light grid and probes,
  which the preview does not have. Brightness and reflections differ between the preview and
  every map.
- **First person is a static framing.** Weapon animations (idle, sprint, ADS) are not loaded.
  The view says so.
- **No hands or arms** in first person. Only the weapon's view model is shown.
- **World models** (third person, pickups) are not previewed. Camo slots on world models use the
  same `weapon_camo_*` images, so a camo tile applies there too.
- Attachment combinations the game does not define (e.g. two scopes) are derived from the single-
  attachment variants and may not match any real loadout.

## Editing

- The text tool uses the fonts installed on your computer. A document opened elsewhere may
  render text with a fallback font.
- Brush engine: round brushes with pressure, hardness, flow and spacing. No textured or image
  brushes.
- Filters are a practical set for textures (blur, sharpen, noise, seams, flips, desaturate,
  invert). There is no general filter-plugin system.
- Selections are pixel masks. There are no vector paths or pen tool.

## PSD

See [psd-compatibility.md](psd-compatibility.md). In short: smart objects and shape layers are
imported as pixels, some effects and adjustments are preserved but not rendered, Dissolve renders
as Normal, and documents over 8192×8192 are refused.

## Adaptation between weapons

Adapting a weapon texture to another weapon matches parts by 3D shape. Weapons that are built
differently (bullpup vs conventional, different magazine shapes) need touching up. The adapt
report shows how much of the target was covered. Camo tiles never need adapting.

## Platform

- Windows only (x64). The game is Windows-only, and the build, installer and tests target
  Windows. The code has no Windows-only dependency apart from game detection and file paths, but
  macOS and Linux builds are untested.
- The installer and portable executable are **not code-signed**. Windows SmartScreen will warn
  on first launch (*More info → Run anyway*).

## Game data

- The weapon database needs OpenAssetTools `Unlinker.exe` (GPL-3.0), which the app does not ship.
  Without it, the app uses a generic preview model, though game images still load from your IWDs.
- Tested with a Steam MW2 installation plus IW4X (49 weapons, 8 camo slots). Other setups
  (disc versions, heavily modded installs, non-English zone folders) may need adjustments. The
  zone path is currently `zone/english`.
- Weapons added by mods are read from `mods/<name>/mod.ff`. Mods that only ship IWDs (no
  FastFile) have no new weapons to read.
