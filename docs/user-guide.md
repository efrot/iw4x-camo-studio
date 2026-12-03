# IW4X Camo Studio — User guide

IW4X Camo Studio makes weapon camouflage for IW4X / Call of Duty: Modern Warfare 2 (2009). You
paint or generate a camo, see it live on the real weapon model, and then export it or install it
into the game. Every install can be undone.

Contents: [First launch](#first-launch) · [The weapon library](#the-weapon-library) ·
[Two kinds of camo](#two-kinds-of-camo) · [The editor](#the-editor) ·
[The 3D preview](#the-3d-preview) · [Generators](#procedural-generators) ·
[Decals and text](#decals-text-and-shapes) · [Importing](#importing-files) ·
[Adapting to another weapon](#adapting-a-camo-to-another-weapon) ·
[Exporting](#exporting) · [Installing](#installing-into-the-game) · [Packs](#projects-templates-and-packs) ·
[Showcase renders](#showcase-renders) · [Safety nets](#autosave-recovery-and-version-history) ·
[Shortcuts](#keyboard-shortcuts)

---

## First launch

The setup wizard opens on first start (Tools → *Game setup* reopens it later).

1. **Game folder.** The wizard looks in your Steam libraries and the usual install folders for a
   folder containing `iw4x.exe` (or `iw4mp.exe`), `main/` and `zone/`. You can also choose the
   folder yourself.
2. **Asset tools.** Reading weapons and models out of the game's FastFiles needs
   OpenAssetTools' `Unlinker.exe`. If it is in the game folder (or you point to it), the wizard
   uses it. Tick *Include mods* to also read weapons from `mods/<name>/mod.ff`.
3. **Weapon database.** *Build* extracts weapons, materials and view models from your own game
   files into the app's cache (about 30 seconds and under 100 MB for the base game).
   You can cancel it at any point.

**No game installed?** Choose *Continue without a game install*. You can still make camo tiles
and textures, preview them on a generic rifle model, and export them. You can connect the game
later.

![Setup](screenshots/20-setup-game-found.png)

The game folder is only read. Nothing is written into it until you choose **Install**.

## The weapon library

The home screen lists every weapon found in your game, with its menu icon, grouped by class
(assault rifles, SMGs, LMGs, snipers, machine pistols, shotguns, handguns, launchers…).
Search by name or file name, filter by source (MW2, IW4X, mods), and star weapons as favourites.

Clicking a weapon opens a drawer. It shows the weapon's camo slots with the game's own
menu swatches, technical details (view model, materials, textures, attachments) and two ways to
start:

- **New camo** for the selected slot, starting from the original camo or a blank tile, at
  128–2048 px.
- **New weapon texture** to repaint the weapon's own colour map, optionally with its specular
  map.

If the game was updated since the database was built, a banner offers to rebuild it.

![Library](screenshots/23-weapon-library.png)

## Two kinds of camo

MW2 has two places a "camo" can live. The app supports both and always tells you which one you
are editing.

| | Camo tile (detail map) | Weapon texture (colour map) |
|---|---|---|
| Game image | `weapon_camo_<slot>` (e.g. `weapon_camo_red_tiger`) | the weapon's `*_col` image (e.g. `weapon_m4_col`) |
| What it changes | That camo slot on **every** weapon that has it | **One** weapon, with or without a camo selected |
| How it looks in game | Tiled over the weapon, mixed into the base texture by the weapon's camo mask (alpha) | Exactly what you paint, mapped through the weapon's UVs |
| Best for | Patterns: woodland, tiger, digital… | Full custom skins, logos in exact places |

For camo tiles, the *Tile 3×3* button in the 2D view previews the tile repeated. Seams
are visible immediately.

## The editor

![Editor](screenshots/26-real-model-generated.png)

**Workspaces** (top bar): *Beginner* (big buttons: generate, paint, colours, export/install),
*Advanced* (everything), *3D Paint* (large 3D view), *Texture* (large 2D view).
**Views:** F1 3D only, F2 2D only, F3 split.

**Layers.** Raster, group, adjustment, fill (colour or gradient), text, shape, decal and
procedural layers. Each has blend modes (26, including Photoshop's), opacity, layer masks
(Q paints on the mask), clipping masks, lock and visibility. Alt-click an eye to solo a layer.

**Channels.** A weapon texture has a *Colour* stack and optionally *Mask* (the camo mask, stored
in the colour map's alpha), *Specular* and *Gloss* stacks. A camo tile has a colour stack.

**Tools.** Move, brush, eraser, paint bucket, gradient, colour picker, rectangle / ellipse /
lasso / magic-wand selections, clone stamp, text, shapes, decals and component select. Brushes
support pen pressure, hardness, flow, spacing and X mirroring. *Only selected part* limits
painting to a weapon component.

**Filters** (Filter menu): blur, sharpen, add noise, offset by half (to check tile seams), make
seamless (blends the edges), flip, rotate 180°, desaturate and invert. **Layer effects**: drop
shadow, outer glow, stroke and colour overlay. **Adjustments** (as layers, non-destructive): hue/saturation,
brightness/contrast, levels, curves, colour balance, gradient map, black & white, invert,
threshold, posterize, selective colour, vibrance.

**History.** Undo/redo (Ctrl+Z / Ctrl+Y). The History tab lists every step and can jump back.

## The 3D preview

The preview loads the weapon's real view model from your game and renders it with a shader that
reproduces IW4's camo blend (see [formats.md](formats.md#how-the-game-applies-a-camo)).

- **MW2** mode: the game's material, normal map, specular/gloss and environment reflection, lit by
  a neutral rig. Level lighting in game varies, so expect brightness differences between maps.
- **Studio**: brighter, even lighting for detail work.
- **Albedo, Mask, UV, Normals, Wire**: inspection modes (UV shows the islands of the texture,
  Mask the camo mask).
- **Compare** (split icon / Ctrl+\\): drag the divider to compare the game's original texture
  with your edit on the same model.
- **Attachments**: the base weapon hides every attachment, exactly as its weapon file does. Pick
  attachments (ACOG, silencer, grenade launcher…) to show them. Only the combinations the game
  defines are offered.
- **Camo slot** menu: preview a weapon texture with any of the weapon's camos.
- **Parts**: hide individual meshes.
- **First person** (F4): a static, game-like first-person framing. Weapon animations are not
  available, which the view says.
- **Painting in 3D**: with the brush, eraser or decal tool, paint directly on the model. Strokes
  are projected into the texture through the model's UVs and occlusion is respected.

![Attachments](screenshots/25b-attachments-acog-silencer.png)

The **Components** list (Weapon tab) names the parts of the model (body, magazine, sight, ACOG…),
derived from the model's bones. Hover to highlight, click to select. With a weapon texture you
can turn a component into a 2D selection. Attachment parts that are not shown are dimmed.

## Procedural generators

The **Generate** tab makes editable camo patterns. Each colour becomes its own layer inside a
group that remembers its recipe. Styles: woodland, desert, urban/arctic, digital, tiger stripe,
splinter, multi-terrain, flecktarn, hex grid, Voronoi cells, carbon fibre, Damascus steel,
marble, topographic, dragon scales, leopard, zebra, circuit board, nebula, brush strokes and
glitch.

Set the seed, scale, palette (and save palettes you like) and style parameters. The mapping space
can be:

- **Tile**: seamless, for camo tiles.
- **UV**: follows the texture layout.
- **Object**: computed on the 3D surface, so patterns continue across UV seams on weapon textures.

New patterns are inserted under your *Paint* layer, so they never cover what you painted.

## Decals, text and shapes

Decals (K) place an image on the weapon. In the 2D view a decal is its own layer and stays
editable: position, scale, rotation, mirroring, repeat (for patterns of stickers), tint and
outline. In the 3D view the decal is projected onto the surface where you click, following its
curvature and skipping hidden surfaces. The result is a new pixel layer, which you can still move,
fade or blend.

Text layers have a font, size, weight, italic, colour, alignment, letter spacing, rotation and
outline. They stay editable. Shapes cover rectangles, ellipses, polygons, stars and lines, with
fill and stroke. Any layer can also carry layer effects.

## Importing files

Drag files onto the window (hold **Shift** to add them as layers), or use File → Open / Place.
Types are recognised by content, not by extension:

- **Images**: PNG, JPEG, WebP, BMP, GIF, TIFF, SVG, TGA, DDS (DXT1/3/5, BC4, BC5, DX10 BC1–5,
  uncompressed), IWI (DXT1/3/5, DXN and uncompressed)
- **Layered**: PSD / PSB (layers kept, see [psd-compatibility.md](psd-compatibility.md))
- **Projects**: `.iw4camo`, `.iw4camopack`
- **Archives**: ZIP / IWD (you choose entries; unsafe paths are refused)
- **Models** (preview only): GLB / glTF, OBJ, FBX, XMODEL_EXPORT

Imports that need a decision or that lost something (a PSD effect, a resized image, a renamed
layer) end with an **import report**.

## Adapting a camo to another weapon

Camo tiles fit every weapon by design: they tile over each weapon's own UVs, so nothing needs
adapting.

For weapon textures, Tools → *Adapt to another weapon* transfers your paint to another weapon's
texture. *Per component* matches parts (body to body, magazine to magazine) by their 3D shape,
and *whole weapon* matches the overall shape. The result opens as a new document with a report of
how much of the target was covered. Check it and touch it up, because weapons differ.

## Exporting

**Export** (Ctrl+E) shows the export plan: each game image that will be written, its format,
size and mipmaps, and the original image it replaces (format, size, where it lives in your game).
Every value is editable, and problems are flagged before you export (non-power-of-two size,
missing alpha for a camo mask, a name that does not match the game, and so on).

Outputs:

- **IWD** archive (`images/*.iwi`), ready for a mod folder or for sharing
- loose **IWI** files
- **ZIP** with the IWIs, the same images as PNG and a readme
- flattened **PNG / TGA / DDS**
- layered **PSD / PSB**
- the **project** (`.iw4camo`)

A camo-tile export also writes the matching Create-a-Class menu swatch
(`weapon_camo_menu_<slot>`) unless you untick it.

![Export plan](screenshots/28-export-real.png)

## Installing into the game

**Install** (Ctrl+I) writes the images where IW4X loads them:

- **userraw** (default): loose files in `<game>/userraw/images/`, loaded by the IW4X client for
  every mode
- **a mod**: one archive `mods/<mod>/z_iw4xcamostudio.iwd`, active when that mod is loaded

Before writing, the dialog lists conflicts, such as files already there from you or from other
tools. Anything replaced is backed up first. After writing, each file is read back and its
checksum compared. **Tools → Installed camos** lists every install, shows whether its files are
still intact, and uninstalls with one click, restoring whatever was there before.

Restart the game to load changed images. See [install-guide.md](install-guide.md).

The app checks the files it wrote. It cannot see inside the running game, so look at the
result in game yourself.

## Projects, templates and packs

- **Projects** (`.iw4camo`) keep everything: layers, masks, effects, the generator recipes, the
  target weapon and slot.
- **Templates** (Tools → Templates): built-in starting points, plus any document saved as a
  template.
- **Packs** (`.iw4camopack`, File → Create camo pack) bundle several projects with previews and,
  optionally, their ready-made IWIs. Opening a pack lets you open items or install the images.
- **Batch** (File → Batch): export all open documents into one IWD, install them all, or convert
  a set of images to IWI.

Examples are in the `examples` folder next to the app.

## Showcase renders

File → *Showcase render* (Ctrl+Shift+R) renders the model with your camo for sharing.
Presets: hero, side, other side, top, low angle, front, current view or first person.
Resolutions go up to 4K, plus square and vertical, with an optional transparent background.
Output is a PNG, a GIF turntable or a WebM turntable.

![Showcase](screenshots/31-showcase.png)

## Autosave, recovery and version history

- Unsaved work is autosaved in the background (every 60 s by default, set in Settings).
- After a crash, the app offers to **recover** autosaved documents at the next start.
- **Version history** (File menu): every save of a project is kept as a version. Open any of
  them as a copy.
- Closing the window with unsaved changes asks first.

## Keyboard shortcuts

All shortcuts can be changed in Settings → *Keyboard shortcuts* (Ctrl+/). The command palette
(**Ctrl+K**) runs every command by name.

| Keys | Action | Keys | Action |
|---|---|---|---|
| Ctrl+N | New camo / texture | V | Move |
| Ctrl+O | Open | B | Brush |
| Ctrl+S / Ctrl+Shift+S | Save / Save as | E | Eraser |
| Ctrl+E | Export | G / Shift+G | Bucket / Gradient |
| Ctrl+I | Install | I | Colour picker |
| Ctrl+Shift+R | Showcase render | M / Shift+M | Rectangle / Ellipse select |
| Ctrl+Shift+P | Place image as layer | L / W | Lasso / Magic wand |
| Ctrl+W | Close document | S | Clone stamp |
| Ctrl+H | Weapon library | T / U / K | Text / Shape / Decal |
| Ctrl+Z / Ctrl+Y | Undo / Redo | C | Component select |
| Ctrl+A / Ctrl+D | Select all / Deselect | X / D | Swap / Default colours |
| Ctrl+Shift+I | Invert selection | [ / ] | Brush size |
| Ctrl+Shift+N | New layer | Q | Paint on layer mask |
| Ctrl+J / Ctrl+M | Duplicate / Merge down | F1 / F2 / F3 | 3D / 2D / Split view |
| Ctrl+G / Ctrl+Shift+G | Group / Ungroup | F | Fit texture |
| Ctrl+Alt+G | Clipping mask | F4 | First-person framing |
| Ctrl+] / Ctrl+[ | Layer up / down | Ctrl+\\ | Compare original |
| Delete | Clear selection | Tab | Toggle panels |
| Shift+Backspace | Fill selection | Ctrl+K | Command palette |
| Ctrl+, | Settings | F12 | This guide |
