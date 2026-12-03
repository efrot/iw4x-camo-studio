# File formats

This page documents what IW4X Camo Studio reads and writes, and what was learned about the
game's formats. Statements marked *verified* were checked against the retail MW2 / IW4X files of
a real installation (`main/iw_*.iwd`, `zone/english/common_mp.ff` dumped with OpenAssetTools)
and against the IW4X client source. Statements marked *assumption* were not verified.

## How the game applies a camo

*Verified* by dumping weapons, materials and models with OpenAssetTools.

- A camo is **not** a material parameter. Every camo of a weapon is a **separate view model**.
  The weapon file lists `gunModel` (no camo) and `gunModel2` … `gunModel9`. Index *n* is the
  camo in `mp/camotable.csv` row *n* (1 woodland, 2 desert, 3 arctic, 4 digital, 5 red urban,
  6 red tiger, 7 blue tiger, 8 orange fall).
- The camo models use copies of the weapon's materials (e.g. `mc/mtl_weapon_m4_camo_red_tiger`).
  These copies add a `detailMap` sampler bound to `weapon_camo_<id>`, with a per-material
  `detailScale` constant (how many times the tile repeats; e.g. 2.4 on the Intervention).
- The camo shader (`mc_l_sm_r0c0d0n0s0…` family) mixes the tile into the colour map:

  ```
  albedo = colorMap.rgb + (detailMap(uv * detailScale).rgb - 0.5) * colorMap.a
  ```

  So **50% grey is neutral** in a camo tile, and the **alpha channel of the weapon's colour map
  is the camo mask**. Where alpha is 0 the camo has no effect (metal parts, sights). Where it is
  255 the tile has its full effect.
- Retail `weapon_camo_*` images are **128×128 DXT1 with mipmaps, flags 0x340**. Menu swatches
  `weapon_camo_menu_*` are **408×152 DXT5, flags 0x173** (no mipmaps, clamped).
- Attachments are geometry inside the same view model. A weapon file's `hideTags` lists the bones
  that are hidden. The base weapon hides every attachment, and each variant file
  (`m4_acog_mp`, `m4_acog_silencer_mp`, …) lists its own set.

The 3D preview uses the same formula and also reproduces the normal-map decoding
(`x = n.a·4.08 − 2.08`, `y = n.g·4.0645 − 2.0645`), specular (rgb² colour, alpha gloss), the
fresnel term and the gloss-to-reflection-LOD mapping. Lighting in game depends on the map's
light grid and probes. The preview uses a neutral rig instead (*approximation*).

## IWI (Infinity Ward Image)

*Verified* against retail files. Read and written by `src/shared/formats/iwi.ts`.

IW4 uses version 8 with a 32-byte header:

| Offset | Type | Field |
|---|---|---|
| 0 | char[3] | `IWi` |
| 3 | u8 | version (8) |
| 4 | u32 | flags |
| 8 | u8 | format |
| 9 | u8 | unused |
| 10 | u16[3] | width, height, depth |
| 16 | u32[4] | file size when the 0…3 largest mips are skipped (picmip) |
| 32 | … | mip data, **smallest mip first** |

Formats: 1 RGBA (stored B,G,R,A), 2 RGB, 3 luminance-alpha, 4 luminance, 5 alpha,
11 DXT1, 12 DXT3, 13 DXT5, 14 DXN (BC5). Wavelet formats (6–10) are not used by IW4 and are not
supported.

Flags used by camo work: `0x1` no picmip, `0x2` no mipmaps, `0x10`/`0x20` clamp U/V, `0x40` alpha-
weighted colours, `0x100` sRGB gamma, `0x200` piecewise-linear gamma, `0x1000` normal map.
Export keeps the original image's flags (minus *no mipmaps* when you enable mipmaps), so an
exported image behaves like the one it replaces.

IW3 (version 6, 28-byte header) is read too, for importing CoD4 textures.

## IWD

A ZIP archive. Images go in `images/<name>.iwi`. The game loads IWDs from `main/` and from the
active mod folder in name order, and **later archives override earlier ones**. For that reason
the mod install uses `z_iw4xcamostudio.iwd`. Exports use deflate (store for already-compressed
entries), and entry paths are validated (no absolute paths, no `..`, no drive letters).

## userraw

*Verified* in the IW4X client source (`Components/Modules/FileSystem.cpp`): `userraw` is
registered as a search path after `main`, so `userraw/images/<name>.iwi` overrides the image
from the IWDs. *Assumption*: whether a given IW4X build (x86 vs the newer x64 "mm" client)
still loads `userraw` may change between client versions. The install guide covers how to check
in game.

## FastFiles (.ff)

Weapons, materials, models and string tables live in compressed FastFiles. The app does not
parse them itself. It runs OpenAssetTools' `Unlinker.exe` (see [extraction.md](extraction.md))
and reads its output: weapon files (`\`-separated key/value pairs), material JSON, GLB models and
CSV string tables.

## DDS

Read: DXT1/3/5, ATI1/BC4, ATI2/BC5, DX10-header BC1–5 and uncompressed RGB(A)/luminance (via
bit masks). Write: DXT1, DXT3, DXT5 and A8R8G8B8, with full mip chains.

## TGA

Read: uncompressed and RLE, true-colour, grey and colour-mapped, either orientation. Write:
32-bit uncompressed.

## PSD / PSB

See [psd-compatibility.md](psd-compatibility.md).

## IW4X Camo Studio project (`.iw4camo`)

A ZIP archive:

```
project.json        manifest: { format: "iw4camo", version, app, savedAt, document, buffers }
buffers/<id>.png    pixel data of each layer / mask (RGBA PNG)
composite.png       flattened result (for previews in other tools)
thumbnail.png       256×256 preview
```

`document` is the layer tree, per channel (`color`, `mask`, `specular`, `gloss`), with blend
modes, masks, effects, adjustments, text, decal and generator recipes, plus the target
(weapon, camo slot, game image names). Loading is defensive. Every value is validated and
clamped, unknown fields are dropped, sizes and buffer counts are capped, and paths inside the
archive must match `buffers/<id>.png`. **Projects never contain code**, and nothing in them is
executed. Older versions are upgraded by registered migrations. A newer version is refused with
a clear message.

## Camo pack (`.iw4camopack`)

A ZIP archive:

```
pack.json                 { format: "iw4camopack", version, name, author, description, items[], images[] }
camos/<name>.iw4camo      the projects
previews/<name>.png       previews
images/<name>.iwi         optional ready-to-install game images
```

## Archive safety (all ZIP-based formats)

Every archive is read through `safeUnzip`, which rejects absolute paths, `..`, drive letters,
backslash tricks and duplicate names. It caps the entry count, each entry's size and the total
uncompressed size (zip bombs), and only extracts entries that match the expected layout.
