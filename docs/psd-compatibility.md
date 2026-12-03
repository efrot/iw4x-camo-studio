# PSD / PSB compatibility

IW4X Camo Studio opens Photoshop documents as **layered documents**, not as flat images. Each
import ends with a **compatibility report** that lists, per layer, what was imported exactly,
what was approximated, what was kept unchanged for export, and what was lost.

**Your PSD is never overwritten.** Saving a document opened from a PSD writes a `.iw4camo`
project. Exporting to PSD always asks for a file name.

Reading and writing use [ag-psd](https://github.com/Agamnentzar/ag-psd). The round trip is
covered by unit tests (`tests/unit/psd-generate.test.ts`, `tests/unit/examples.test.ts`).

## Report statuses

| Status | Meaning |
|---|---|
| supported | Imported as an editable equivalent and rendered the same way |
| approximated | Imported and rendered, but some settings are simplified (the report says which) |
| preserved | Not rendered by the app, but stored and written back unchanged on PSD export |
| rasterised | Imported as pixels (as Photoshop rendered them) |
| unsupported | Ignored |

## Documents

| Feature | Status |
|---|---|
| PSD (version 1) and PSB (version 2), up to 8192×8192 | supported |
| RGB and Grayscale | supported |
| CMYK, Lab, other colour modes | approximated: converted to RGB without colour management |
| 16- and 32-bit channels | approximated: converted to 8 bits (32-bit linear data is converted to sRGB) |
| Artboards | unsupported: flattened into one canvas |

## Layers

| Feature | Status |
|---|---|
| Pixel layers, position, opacity, visibility, lock | supported |
| Groups (nested), pass-through groups | supported |
| Layer masks (incl. disabled masks and default colour) | supported |
| Mask feather / density (Properties panel) | unsupported |
| Vector masks | unsupported: pixels used as stored |
| Clipping masks | supported |
| Fill opacity | supported. With effects present, applied to the whole layer (approximated) |
| Solid colour fill layers | supported |
| Gradient fill layers | imported as rendered pixels |
| Text layers | preserved: shown with Photoshop's pixels; the editable text is written back unless you edit the text in the app |
| Smart objects | rasterised: the embedded or linked source is not kept |
| Shape / vector layers | rasterised |

## Blend modes

All Photoshop blend modes except **Dissolve** are supported: normal, darken, multiply, colour
burn, linear burn, darker colour, lighten, screen, colour dodge, linear dodge (add), lighter
colour, overlay, soft light, hard light, vivid light, linear light, pin light, hard mix,
difference, exclusion, subtract, divide, hue, saturation, colour and luminosity. Dissolve is
rendered as Normal (approximated).

## Adjustment layers

| Adjustment | Status |
|---|---|
| Brightness/Contrast, Levels, Curves, Hue/Saturation (incl. colorize), Color Balance, Black & White, Invert, Posterize, Threshold | supported (live, editable) |
| Gradient Map (solid gradients) | approximated: midpoints and smoothness ignored |
| Vibrance | approximated: the saturation part is ignored |
| Exposure, Photo Filter, Channel Mixer, Selective Color, Color Lookup, Pattern / noise gradients | preserved: kept hidden in the app and written back unchanged |

The app's own Selective Colour adjustment is a different (hue-range) control and is not mapped
to Photoshop's CMYK Selective Color.

## Layer effects

| Effect | Status |
|---|---|
| Drop shadow | approximated: spread, contour and noise ignored |
| Outer glow | approximated: technique, contour and gradient ignored |
| Stroke | supported for colour strokes. Gradient / pattern strokes are drawn as solid colour (approximated) |
| Colour overlay | supported |
| Inner shadow, inner glow, bevel & emboss, satin, gradient overlay, pattern overlay | preserved: not rendered, written back on PSD export |
| Several effects of one kind | approximated: only the first is rendered |
| Effects on groups | unsupported |

## Channel groups (game channels)

A weapon texture has more than colour. When a PSD has top-level groups named `@mask`,
`@specular` or `@gloss`, their contents are imported into the camo-mask, specular and gloss
channels. PSD export writes the app's extra channels the same way, as hidden groups, so
a texture can go to Photoshop and back without losing its mask and specular data.

## Exporting to PSD / PSB

Raster, group, adjustment, fill and text layers, masks, clipping, blend modes, opacity and the
four effects above are written as native Photoshop features. Layers Photoshop has no equivalent
for are written as pixels and listed in the export notes: procedural (generator) layers, decals,
shapes, gradient fills and text edited in the app. Their editable settings are kept only in
`.iw4camo` projects. Choose PSB for documents over 30000 px (not needed for game textures).
