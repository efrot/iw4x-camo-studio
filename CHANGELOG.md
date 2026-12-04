# Changelog

## 0.2.0

A rework for people who have never used an image editor, without taking anything away from those
who have. Projects from 0.1 open unchanged.

**Version 0.1.0 has no updater.** Install 0.2.0 by hand once (the installer replaces 0.1.0 and keeps
your settings and projects); later versions are offered by the app.

### New

- **Three modes over one project**: *Quick Create* (3D weapon and one column of choices),
  *Creative Studio* (adds painting and layers) and *Advanced Studio* (the full 0.1 editor).
  Switching never converts or flattens anything, and undo works across modes.
- **Start page** with recent projects, *Start something new* (weapon → camo or skin → design),
  *Surprise me*, team brand kits and the wardrobe.
- **227 designs** in six groups (Classic MW2, Military, Modern gaming, Premium & luxury,
  Streetwear, Nature & art), all editable and all seamless as camo tiles. 26 new generator styles
  (47 in total).
- **Smart designer**: eight rule-based variations from a style, colours and a mood. No AI model,
  nothing leaves the computer.
- **Surprise me** with locks (pattern, colours, single colours, finish, overlay) and four levels;
  **mixer** for layering two designs.
- **Colours**: edit any colour of a design, 42 curated palettes, palettes built from one colour,
  colours from a picture, and a floating **reference image** with a colour picker.
- **Parts** for weapon skins: colour the stock, magazine, scope and other parts separately, from
  the game model's own texture islands.
- **Graphics**: logo upload with automatic background removal and trimming, 35 stickers, *My
  graphics*, placement on a part.
- **Text**: 12 styles, the gamertag remembered.
- **Team brand kits**: team colours, logo and member names; one copy per member, or the same design
  on several weapons at once.
- **Finishes** baked into the texture (worn paint, scratches, rust, dirt, carbon and more), and
  matte / glossy through the specular map for weapon skins. Effects a texture cannot make in MW2
  are not offered.
- **Preview**: eight camera angles, first-person framing, turntable, before/after, *hold to see
  before the last change*, and a **tile check** that shows the tile 3×3, measures the seam and can
  blend the edges.
- **Put it in the game**: one check with *Ready*, *Attention needed* or *Cannot install yet*, each
  finding in plain words with a fix, then *Play with it*, *Share with friends*, *Edit in another
  program*, *Keep a backup* or *Take a picture*.
- **Wardrobe**: everything the app installed, with status and *Remove*, plus named profiles to
  switch between sets of camos.
- **PSD assistant**: when a PSD is opened, it guesses whether it is a camo tile or a weapon skin
  and for which weapon and image, from the names, the size and an `@mask` group.
- **Guided tour** of Quick Create, and a next-step bar that suggests what to do next.
- **Plain-word commands** in Ctrl+K ("make shiny", "add logo", "put camo in game", "random"…).
- **Automatic updates** for the installed version: checks GitHub releases, asks before
  downloading, verifies the SHA-512 and installs on restart. The portable version shows when a new
  version is out. Can be turned off in *Settings → Updates*.
- **Interface size** (Ctrl+= / Ctrl+− / Ctrl+0, 80–150 %), and a layout tested at 1280×720.

### Changed

- The 0.1 workspaces *Beginner*, *Advanced*, *3D Paint* and *Texture* became the three modes
  (*Beginner* → Quick Create, the others → Advanced Studio).
- Plain language throughout: "camo" and "skin" instead of detail map and colour map in the
  everyday modes; technical terms remain in Advanced Studio.
- Setup ends with *Start creating* on the start page.
- The *Make seamless* filter now cross-fades with the half-offset copy, which removes seams of
  photos and gradients reliably.
- Renaming a text layer follows its text (`Text: <name>`).
- Faster editing of large documents (measured on a 2048² PSD with 31 layers): edits that cannot
  change the picture (rename, lock, collapse, new empty layer) are no longer recomposited (4.8 s →
  0.04 s for a new layer); undo and redo of strokes and filters redo only the changed area (4.7 s →
  0.6 s); layer thumbnails no longer copy whole layers; saving reuses the picture the editor shows
  (12.9 s → 8.3 s). See [docs/performance.md](docs/performance.md).
- Questions such as "Remove from the game?" or "Close without saving?" are dialogs of the app
  instead of the system's message boxes, which did not match the app and could stay on screen.

### Fixed

- The 3D view could stay blank when a second document of the same weapon was opened before the
  view had its size.

### Known limitations

Nothing made with the app has been checked inside a running game yet. See
[docs/known-limitations.md](docs/known-limitations.md).

## 0.1.0

First public release: layer editor with 26 blend modes, masks, adjustment layers and layer
effects; painting on the 3D model; 21 procedural generators; the real MW2 view models with the
game's camo blend and attachments; IWI / DDS / TGA / PNG / PSD / IWD import and export; installer
with backups, verification and uninstall; packs, templates, showcase renders, cross-weapon
adaptation, autosave and crash recovery.
