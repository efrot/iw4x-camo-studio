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

## Designs, finishes and effects

- **Camo tiles only change colour.** MW2 uses the `weapon_camo_*` image as a colour detail map, so
  a camo tile cannot change shine. *Matte* and *Glossy* write the weapon's specular map and need a
  weapon skin; the app says so and offers to make one.
- **No glow, reflections, holograms or animation.** A texture cannot make them in MW2, so they
  are not offered. Wear, scratches, rust, dirt and similar finishes are painted into the colours
  ("in the texture") and do show in game.
- **Design thumbnails show the flat pattern**, not the pattern on a weapon.
- The **Smart designer** and **Surprise me** are rule-based (colour harmony, contrast and style
  rules with a random seed). There is no AI model in the app and nothing is sent anywhere.
- **"…-inspired" designs** are original patterns in a familiar style. The game's own camos are
  never copied into the app; *The original camo* (in *Start something new*) reads them from your installation.
- **Parts** need the game's 3D model of the weapon (they come from its UV islands). On the
  stand-in rifle and for camo tiles, parts cannot be coloured separately. Parts that share texture
  space on the game model change together.
- **Logo background removal** removes one background colour (plus anti-aliased edges). Photos with
  busy backgrounds need an image editor or a PNG with transparency.
- The **tile seam check** measures the colour step where the tile wraps against the strongest step
  inside the tile. It is a guide: a seam that is soft but long may pass, and very noisy images
  hide seams from it as from the eye.
- The **reference image** lives only in the app window. It is not saved in the project.

## 3D preview

- **Lighting is an approximation.** The camo blend, normal map decoding, specular and fresnel
  follow the game's shaders, but in game, lighting comes from each map's light grid and probes,
  which the preview does not have. Brightness and reflections differ between the preview and
  every map.
- **First person is a static framing.** Weapon animations (idle, sprint, ADS) and the in-game
  field of view are not simulated. The view says so.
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
- **Large documents are slow to change as a whole.** Hiding, moving or duplicating a full-size
  group recomposites every layer: 3–5 s for a 2048² PSD with 31 layers on the test machine.
  Painting, undo, redo and label changes stay fast. 100 full-size 2048² layers are past what the
  app handles well (about 9 GB of memory, very slow saving). See [performance.md](performance.md).

## PSD

See [psd-compatibility.md](psd-compatibility.md). In short: smart objects and shape layers are
imported as pixels, some effects and adjustments are preserved but not rendered, Dissolve renders
as Normal, and documents over 8192×8192 are refused.

## Adaptation between weapons

Adapting a weapon texture to another weapon matches parts by 3D shape. Weapons that are built
differently (bullpup vs conventional, different magazine shapes) need touching up. The adapt
report shows how much of the target was covered. Camo tiles never need adapting.

## Updates

- **0.1.0 has no updater.** Install 0.2.0 by hand once; later versions are offered automatically.
- Automatic updates work for the installed (setup) version only. The portable `.exe` cannot
  replace itself: it shows that a new version exists and opens the download page.
- Updates come from the GitHub releases of efrot/iw4x-camo-studio. The download is checked
  against the SHA-512 in the release's `latest.yml`, but the builds are not code-signed, so the
  check proves the file matches the release, not who built it.

## Interface

- Tested from 1280×720 upwards. On 4K screens, use Windows scaling or the app's interface size
  (Ctrl+= / Ctrl+−, *Settings → General*). Text below the 90 % interface size is small.
- The tour covers Quick Create only.

## Sharing

- A **weapon skin** is built on the game's own texture of that weapon: the *Keep weapon details*
  layer carries its shading, and the finished image is mixed from it. A shared skin pack therefore
  contains a changed copy of that game texture (in the image and in the project). Camo tiles made
  from the design library contain no game data. Share skins only where that is acceptable.

## Not done from the 0.2 brief

The 0.2 brief asked for more than this release contains. These parts are **not implemented** (or
only in the simpler 0.1 form), rather than shipped as placeholders:

- **Brushes**: six presets (marker, airbrush, fine detail, wide, weathering, eraser) plus the 0.1
  brush settings. No brush tips, custom brush import, rotation, randomness, stabilisation or stroke
  smoothing; no *paint matching colours*, *protect areas* or stencils.
- **Drag and drop** works on the whole window (Shift adds as layers). Dropping onto a specific
  panel (an image onto *Colours* for a palette, a font onto *Text*…) does not do anything special.
- **Comparison**: original versus edited (slider) and *hold to see before the last change*. No
  side-by-side of two designs, two weapons or two versions, no grid, no synchronised cameras.
- **Camera**: eight named angles plus *Reset camera* (fits the weapon); no bottom or rear presets.
- **Worldmodel (third-person) preview, weapon animations, hands and field of view** were not
  attempted. First person is a static framing, labelled as such.
- **Collections across weapons**: a design can be put on several weapons at once (*team weapons*),
  and the 0.1 *Adapt to another weapon* still transfers painted skins one weapon at a time. There is
  no collection view with per-weapon review and correction, and no adaptation of logos placed on
  parts.
- **Project browser**: recent projects with previews on the start page. No tags, collections,
  archive, rename or descriptions.
- **Branching design history**: undo history and saved versions as in 0.1; no named checkpoints or
  branches with thumbnails.
- **Pack creator and showcase creator** are the 0.1 versions (several projects into one pack;
  showcase renders and turntables). No generated cover images, install instructions or
  conflict check across packs.
- **IW4Iris** integration was not investigated.
- **Accessibility**: interface size and keyboard focus are in; adjustable panel sizes, a
  high-contrast theme and screen-reader testing are not. 1366×768, 1920×1080, 2560×1440 and
  3840×2160 were not each tested on real displays; only 1280×720 is tested automatically.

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
