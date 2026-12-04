# IW4X Camo Studio — User guide

IW4X Camo Studio makes weapon camos and weapon skins for IW4X / Call of Duty: Modern Warfare 2
(2009). Pick a weapon and a design, make it yours with colours, a logo and your gamertag, see it on
the real weapon model, and put it in the game or share it. Every install can be undone.

The first half of this guide covers the everyday way of working (**Quick Create**). The second
half is the reference for the full editor (**Advanced Studio**).

Everyday: [First launch](#first-launch) · [The start page](#the-start-page) ·
[Three modes](#three-modes-one-project) · [Quick Create](#quick-create) ·
[Put it in the game](#put-it-in-the-game) · [Wardrobe](#wardrobe) ·
[Team brand kits](#team-brand-kits) · [PSD files](#psd-files-and-the-psd-assistant) ·
[Typing what you want](#typing-what-you-want) · [Updates](#updates) · [Interface size](#interface-size-and-small-screens)

Reference: [Weapon library](#the-weapon-library) · [Two kinds of camo](#two-kinds-of-camo) ·
[The editor](#the-editor) · [The 3D preview](#the-3d-preview) ·
[Generators](#procedural-generators) · [Decals and text](#decals-text-and-shapes) ·
[Importing](#importing-files) · [Adapting to another weapon](#adapting-a-camo-to-another-weapon) ·
[Exporting](#exporting) · [Installing](#installing-into-the-game) ·
[Packs](#projects-templates-and-packs) · [Showcase renders](#showcase-renders) ·
[Safety nets](#autosave-recovery-and-version-history) · [Shortcuts](#keyboard-shortcuts)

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

## The start page

![Start page](screenshots/40-start-page.png)

The start page has two tabs: **Start** (recent projects, *Start something new*, *Surprise me*,
team brand kits and the wardrobe) and **Weapons** (the weapon library). *Open…* opens a project,
image, PSD, IWD or pack. Ctrl+H comes back here from any document.

**Start something new** asks three things, one at a time, and every step has a sensible default:

1. **Which weapon?** Search or pick from the list (without a game: the stand-in rifle).
2. **Camo or skin?** A *camo* changes one camo slot on every weapon that has it. A *skin*
   repaints one weapon. The dialog explains both and says which slots the weapon has.
3. **How to start?** Any of the 227 designs, *Surprise me*, the game's original camo or texture,
   or *My own file* (PSD, image, IWI, IWD or project).

Clicking one of the featured designs on the start page skips step 3.

## Three modes, one project

The buttons at the top switch between three ways of looking at the same document:

| Mode | Shows |
|---|---|
| **Quick Create** | The 3D weapon and one column of choices: Design, Colours, Parts, Graphics, Text, Finish, Preview. |
| **Creative Studio** | The same, plus painting with brushes and the layer list. |
| **Advanced Studio** | Every tool: layers, masks, selections, filters, channels, generators, history, and the flat texture beside the 3D view. |

Switching never converts, flattens or loses anything, and Ctrl+Z works across modes. A design from
Quick Create appears in Advanced Studio as a layer group called *Design: …* that still remembers
its recipe.

## Quick Create

![Quick Create](screenshots/42-quick-create.png)

The first time, a banner offers **Show me around**: a one-minute tour that rings each control and
explains it. Steps that ask you to click something move on when you do. *Help → Show me around*
(or Ctrl+K "tour") runs it again. After each change, a small bar under the weapon suggests what to do next.

### Design

227 designs in six groups: *Classic MW2*, *Military*, *Modern gaming*, *Premium & luxury*,
*Streetwear* and *Nature & art*. Search by name or by words like "gold", "digital" or "neon".
Designs named "…-inspired" are original patterns in a familiar style, not copies of the game's
camos (to start from the game's own camo, choose *The original camo* in *Start something new*).

- **Smart designer**: choose a style, colours and a mood, and
  it suggests eight variations to pick from. It follows colour and contrast rules with a random
  seed; it is not AI, and nothing leaves your computer.
- **Surprise me** makes a random design. Lock what you want to keep (pattern, colours, single
  colours, finish, overlay) and choose how far it may go: *Subtle*, *Balanced*, *Creative* or
  *Chaotic*. Ctrl+Z goes back.
- **Mixer** puts one design over another with a blend and an amount.

![Smart designer](screenshots/48-designer.png)

### Colours

Click any colour of the design to change it. *Palettes* has 42 curated colour sets; *From one
colour* builds complementary, analogous, triadic and other sets around a colour you choose;
*From a picture* takes the main colours of an image. **Reference image** keeps a picture beside the
weapon (a real camo, a jersey, a sneaker): click it to pick a colour, click a swatch to copy it,
or *Use these colours* to put its colours on the design. The reference is not saved in the project
and never goes into the game.

### Parts (weapon skins)

Colour the stock, magazine, scope, barrel and other parts separately. The parts come from the
islands of the game model's own texture, so this needs the game's model of the weapon (not
available on the stand-in rifle or for camo tiles). Parts that share texture space in the game
change together; the panel says when that happens.

### Graphics

**Upload a logo**: PNG, JPEG, SVG, PSD and the other image formats. If the logo has a solid
background, the app removes it (the colour touching the border; *Also inside the logo* also
removes enclosed areas of that colour, such as the holes in letters) and trims the empty edges.
*How much to remove* sets the tolerance, and you can keep the background instead. Logos can be
kept in *My graphics* for other weapons. **Stickers**: 35 built-in shapes and symbols. Size, turn,
move, mirror, outline, shadow and repeat them. On a weapon skin, *Place on* centres new graphics on
a part (stock, magazine…). On a camo tile, a graphic repeats with the tile, so for one logo in one
place make a skin.

### Text

Type your gamertag (it is remembered) and choose one of 12 styles: military stencil, sports
jersey, esports, graffiti, luxury, tech HUD, neon, retro, engraved and more. Font, size, colour and
outline can be changed after picking a style. Members of your team brand kit appear as one-click names.

### Finish

Worn paint, scratches, rust, dirt, carbon, brushed metal and the other finishes are painted into
the colours of the texture, so they show in the game. **Matte** and **Glossy** change the shine,
which MW2 reads from the weapon's specular map: they need a weapon skin, and the panel offers to
make one. Effects a texture cannot make in MW2 (light-emitting glow, real reflections, animation)
are not offered. (The *Neon* text style paints a halo into the colours; it does not light up.)

### Preview

Eight camera angles (three-quarter, side, other side, top, muzzle, stock, low angle, close-up),
*first person* (a static framing; animations are not simulated), turntable, *before / after*
against the game's original (drag the line on the weapon), *hold to see before the last change*,
and lighting (game, studio, flat colours). Attachments and the camo slot are in the 3D view's
toolbar in Advanced Studio. For camo tiles, **Check the tile** shows the tile repeated 3×3 and says whether
the edges meet without a visible seam. *Blend the edges* removes a seam from imported pictures.

## Put it in the game

**Put it in the game** (top right, Ctrl+I) first checks your design and shows one of:

- **Ready**: nothing to fix.
- **Attention needed**: it will work, but something deserves a look (for example the project is
  not saved, or a texture is larger than the original).
- **Cannot install yet**: something must change first (for example no game folder, or an image
  that cannot be written). Each finding is in plain words with a button that fixes it or takes you
  there.

![Put it in the game](screenshots/61-export-hub-game.png)

Then choose what you want to do:

- **Play with it**: installs into the game (see [Installing](#installing-into-the-game)).
- **Share with friends**: saves a `.iw4camopack` with the project and ready-made game images.
  Friends open it in the app and install it in one click.
- **Edit in another program**: PNG, layered PSD, TGA, DDS, IWI or IWD (the advanced export plan).
- **Keep a backup**: saves the project.
- **Take a picture**: a showcase render.

## Wardrobe

![Wardrobe](screenshots/71-wardrobe.png)

The **Wardrobe** (start page or Ctrl+K "wardrobe") lists what the app has installed into the game
right now, with a preview of each image, whether its files are still intact, and *Remove*, which
restores whatever was there before. **Profiles** save the current set of installed camos under a
name ("Clan night", "Sniper only"). *Wear* switches to a profile: it removes what the app installed
(restoring the backups) and installs the profile's images.

## Team brand kits

A brand kit keeps team colours, a logo and member gamertags. From **Team brand kits** you can:

- put the kit's colours and logo on the open design;
- make **one copy per member**, each with that member's name in place of the text you choose;
- make **team weapons**: the same design on several weapons at once, one new document each.

![Team weapons](screenshots/64-team-weapons.png)

## PSD files and the PSD assistant

Opening a PSD keeps its layers, groups, masks, blend modes and text (see
[psd-compatibility.md](psd-compatibility.md)). The **PSD assistant** then asks what the file is
for (camo tile or weapon skin, which weapon, which camo slot or texture) and pre-selects its best
guess from the file and layer names, the image size and an `@mask` group. A report lists anything
that could only be approximated. Saving as PSD writes a new file; your original PSD is never
overwritten.

![PSD assistant](screenshots/65-psd-assistant.png)

## Typing what you want

**Ctrl+K** opens the command box. It understands everyday words as well as command names:
"make shiny", "random", "add logo", "gamertag", "team", "put camo in game", "share", "reference",
"tour", "remove from game" and so on.

## Updates

The installed version checks GitHub for a new release shortly after start and every six hours. It
asks before downloading, checks the download against the release's SHA-512 and installs it when
you click **Restart and update** (or the next time you close the app). *Settings → Updates* has
*Check now* and the switch to turn automatic checks off. The portable version cannot replace
itself: it tells you a new version exists and opens the download page.

![Updates](screenshots/54-updates.png)

## Interface size and small screens

The app works from 1280×720 upwards. **Ctrl+=**, **Ctrl+−** and **Ctrl+0** change the interface
size (*Settings → Interface size*, 80 % to 150 %); on 4K screens, a larger size or Windows display
scaling keeps text readable. Buttons and fields show a focus ring when used with the keyboard.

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

For camo tiles, the *Tile 3×3* button in the 2D view (or *Check the tile* in Quick Create's
Preview) shows the tile repeated, so seams are visible immediately.

## The editor

![Editor](screenshots/26-real-model-generated.png)

This section describes **Advanced Studio**. **Views:** F1 3D only, F2 2D only, F3 split. Tab hides
the panels.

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

*Put it in the game* (above) covers the common cases. **Export** (Ctrl+E, or *Edit in another
program*) shows the full export plan: each game image that will be written, its format,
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
checksum compared. The **Wardrobe** (or Tools → *Installed camos* for the detailed view) lists every install, shows whether its files are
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

- Unsaved work is autosaved in the background (every 60 s by default, 15 s to 10 min in Settings).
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
