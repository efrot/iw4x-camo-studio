# Installing camos into the game

This page covers **Install** in IW4X Camo Studio: where files go, what is backed up, and how to
undo it. To install the app itself, see the [README](../README.md#download).

## Where camos are installed

| Target | Files written | When the game uses them |
|---|---|---|
| **userraw** (default) | `<game>/userraw/images/<image>.iwi` | Always. IW4X searches `userraw` after `main` (from the IW4X client source) |
| **Mod** | `<game>/mods/<mod>/z_iw4xcamostudio.iwd` | When that mod is loaded (*Mods* menu or `fs_game mods/<mod>`) |

Nothing else is touched. **Original game archives (`main/*.iwd`, `zone/*.ff`) are never
modified**, the game executable is never modified, and nothing is injected into a running game.
No administrator rights are needed, unless your game folder itself is write-protected (for
example under `C:\Program Files`). In that case, move the game or give your user write access.
Don't run the app as administrator.

Only `images/*.iwi` files with valid IWI headers and plain names (`a–z 0–9 _ ~ # & . -`) can be
installed. Every write goes to a temporary file first and is then renamed into place.

## Before installing: conflicts

The install dialog lists, for every image:

- **an existing custom file** with the same name in `userraw/images` (yours or another tool's).
  It is backed up and replaced.
- **a mod or server IWD that ships the same image**. While that mod is loaded, its copy wins over
  `userraw`. Install into that mod instead, or accept that the camo only shows outside it.
- **files installed by the app before**. These are replaced, and the oldest backup is kept, so
  uninstalling still restores the original.

## After installing: verification

Every written file is read back and its SHA-256 compared with what was meant to be written. For
mod IWDs, the entries inside the archive are checked. The result screen lists each file as
*verified*.

The app cannot see what the running game renders. The checks prove the right bytes are in the
right place, not that you will like the result in game. Start the game, open Create-a-Class
(camo slots) or pick up the weapon, and look.

**Restart the game** after installing so it picks up the new files.

## The camo manager (Tools → Installed camos)

Lists every install for the current game folder, with its target, date, project and files, and
re-checks each file:

| State | Meaning |
|---|---|
| intact | the file is exactly what the app installed |
| modified | something else changed the file since |
| missing | the file was deleted |

It also lists custom images in `userraw/images` that the app did *not* install, so you can see
what else is overriding game images.

**Uninstall** restores the previous state:

- userraw: the backed-up original is copied back, or the file is removed if nothing was there
  before. A file that was changed outside the app is **left alone** and reported.
- mod: `z_iw4xcamostudio.iwd` is rebuilt without this install's images, or restored from its
  backup, or removed if this was the only install.

## Where the app keeps its records

In `%APPDATA%\IW4X Camo Studio\`:

```
installs/<game folder hash>.json   install records (one manifest per game folder)
backups/<install id>/…             copies of every file an install replaced
```

These stay when you uninstall the app, so camos installed with an old version can still be
removed and their originals restored. Delete the folder only when you no longer need that.

## Troubleshooting

- **The camo doesn't change in game.** Restart the game. Make sure the image name in the export
  plan matches the slot you equip (e.g. `weapon_camo_red_tiger` for Red Tiger). If a mod is
  loaded, check the conflict list. If you use a client that does not load `userraw` (see
  [known-limitations.md](known-limitations.md)), install into a mod instead and load that mod.
- **Only some weapons show it.** A camo tile replaces the slot on every weapon, but a weapon
  whose colour map has little camo mask (alpha) shows little camo. That is the game's design.
  Use a weapon texture for full coverage.
- **Colours look darker / lighter than in the app.** Map lighting differs. Use *Compare* and the
  MW2 render mode, and check in a few maps.
- **Black or purple weapon.** Usually an image of the wrong format for its material (e.g. a
  normal map replaced by a colour image). Uninstall in the manager, then check the export plan
  warnings.
