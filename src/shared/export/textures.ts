/**
 * Turns a document into game-ready texture data and validates it against IW4 rules.
 *
 * Colour map (weapon skins): RGB = colour channel; alpha = camo mask channel (how strongly the
 * camo detail map is applied; IW4: albedo = col.rgb + (detail - 0.5) * col.a).
 * Camo detail map (camo documents): RGB only; 50% grey is neutral, so transparent areas export
 * as neutral grey. Retail camo images are 128×128 DXT1 with mips and flags 0x340.
 */
import type { DocumentData } from '../document/model';
import type { PixelSource } from '../document/composite';
import { compositeStack } from '../document/composite';
import type { Raster } from '../image/raster';
import { buildMipChain, createRaster, isPowerOfTwo, nextPowerOfTwo, resizeRaster } from '../image/raster';
import { IwiFlags, IwiFormat, RETAIL_COLOR_FLAGS, formatName, writeIwi, type IwiHeader } from '../formats/iwi';
import { writeDds } from '../formats/dds';

export const IMAGE_NAME_RE = /^[a-z0-9_~\-]{1,63}$/;
export const MENU_SWATCH_SIZE = { width: 408, height: 152 };
export const MENU_SWATCH_FLAGS = 0x173;

export interface ChannelMaps {
  /** RGBA: rgb colour, alpha = mask (skins) or 255 (camo) */
  color: Raster;
  hasMask: boolean;
  /** RGBA: rgb specular, alpha = gloss; null when the document has no spec channels */
  spec: Raster | null;
}

function lumaToAlpha(rgb: Uint8ClampedArray, into: Uint8ClampedArray): void {
  for (let i = 0; i < into.length; i += 4) into[i + 3] = Math.round(0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2]);
}

/** Composite every channel stack of the document into final maps. */
export function buildChannelMaps(doc: DocumentData, src: PixelSource): ChannelMaps {
  const W = doc.width, H = doc.height;
  const bg: [number, number, number, number] = doc.kind === 'camo' ? [128, 128, 128, 255] : [0, 0, 0, 255];
  const col = compositeStack(doc.stacks.color ?? [], src, W, H, { background: bg });
  const color = { width: W, height: H, data: new Uint8ClampedArray(col.data) };
  const maskStack = doc.stacks.mask;
  const hasMask = doc.kind === 'skin' && !!maskStack?.length;
  if (hasMask) {
    const m = compositeStack(maskStack!, src, W, H, { background: [0, 0, 0, 255] });
    lumaToAlpha(m.data, color.data);
  } else {
    for (let i = 3; i < color.data.length; i += 4) color.data[i] = 255;
  }
  let spec: Raster | null = null;
  if (doc.stacks.specular?.length || doc.stacks.gloss?.length) {
    const s = compositeStack(doc.stacks.specular ?? [], src, W, H, { background: [0, 0, 0, 255] });
    spec = { width: W, height: H, data: new Uint8ClampedArray(s.data) };
    if (doc.stacks.gloss?.length) {
      const g = compositeStack(doc.stacks.gloss, src, W, H, { background: [128, 128, 128, 255] });
      lumaToAlpha(g.data, spec.data);
    } else for (let i = 3; i < spec.data.length; i += 4) spec.data[i] = 255;
  }
  return { color, hasMask, spec };
}

export type GameFormat = 'DXT1' | 'DXT3' | 'DXT5' | 'RGBA';
const IWI_OF: Record<GameFormat, IwiFormat.DXT1 | IwiFormat.DXT3 | IwiFormat.DXT5 | IwiFormat.BITMAP_RGBA> = {
  DXT1: IwiFormat.DXT1, DXT3: IwiFormat.DXT3, DXT5: IwiFormat.DXT5, RGBA: IwiFormat.BITMAP_RGBA,
};

export interface ImageTarget {
  name: string;
  format: GameFormat;
  flags: number;
  mipmaps: boolean;
  width: number;
  height: number;
}

export interface TargetCheck {
  errors: string[];
  warnings: string[];
  info: string[];
}

export function gameFormatOf(fmt: number): GameFormat | null {
  if (fmt === IwiFormat.DXT1) return 'DXT1';
  if (fmt === IwiFormat.DXT3) return 'DXT3';
  if (fmt === IwiFormat.DXT5) return 'DXT5';
  if (fmt === IwiFormat.BITMAP_RGBA) return 'RGBA';
  return null;
}

/** Default output settings: match the original game image when known, else IW4 retail conventions. */
export function defaultTarget(doc: DocumentData, name: string, original?: IwiHeader | null, needsAlpha = false): ImageTarget {
  if (original) {
    let format = gameFormatOf(original.format) ?? 'DXT5';
    if (needsAlpha && format === 'DXT1') format = 'DXT5';
    return { name, format, flags: original.flags & ~IwiFlags.NOMIPMAPS, mipmaps: !(original.flags & IwiFlags.NOMIPMAPS), width: original.width, height: original.height };
  }
  if (doc.kind === 'camo') return { name, format: 'DXT1', flags: RETAIL_COLOR_FLAGS, mipmaps: true, width: doc.width, height: doc.height };
  return { name, format: needsAlpha ? 'DXT5' : 'DXT1', flags: RETAIL_COLOR_FLAGS, mipmaps: true, width: doc.width, height: doc.height };
}

export function checkTarget(t: ImageTarget, image: Raster, ctx: { original?: IwiHeader | null; hasMask?: boolean; isCamo?: boolean } = {}): TargetCheck {
  const errors: string[] = [], warnings: string[] = [], info: string[] = [];
  if (!IMAGE_NAME_RE.test(t.name)) errors.push(`Image name "${t.name}" is invalid: use lowercase letters, digits, _ - ~ (max 63 characters).`);
  if (t.width < 4 || t.height < 4) errors.push('Textures must be at least 4×4 pixels.');
  if (t.width > 4096 || t.height > 4096) errors.push('IW4 does not support textures larger than 4096 pixels.');
  if (t.mipmaps && (!isPowerOfTwo(t.width) || !isPowerOfTwo(t.height))) errors.push(`Mipmapped textures must be power-of-two sized (${t.width}×${t.height}). Use ${nextPowerOfTwo(t.width)}×${nextPowerOfTwo(t.height)} or disable mipmaps.`);
  if (t.format !== 'RGBA' && (t.width % 4 || t.height % 4)) errors.push('DXT compression needs dimensions divisible by 4.');
  if (image.width !== t.width || image.height !== t.height) info.push(`The image will be resampled from ${image.width}×${image.height} to ${t.width}×${t.height}.`);
  if (ctx.hasMask && t.format === 'DXT1') warnings.push('DXT1 has no alpha channel: the camo mask will be lost and camo will cover the whole texture. Use DXT5 to keep the mask.');
  if (t.format === 'DXT1' && !ctx.isCamo) {
    let partial = false;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i] < 250) { partial = true; break; }
    if (partial && !ctx.hasMask) warnings.push('The image has transparency, which DXT1 cannot store.');
  }
  if (ctx.original) {
    const o = ctx.original;
    if (o.width !== t.width || o.height !== t.height) warnings.push(`The original game image is ${o.width}×${o.height}; a different size works but changes memory use and how detail maps tile on it.`);
    if (gameFormatOf(o.format) !== t.format) info.push(`Format changes from ${formatName(o.format)} (original) to ${t.format}.`);
    if (o.flags !== t.flags && !(o.flags & IwiFlags.NOMIPMAPS) === t.mipmaps) info.push(`Flags differ from the original (0x${o.flags.toString(16)} → 0x${t.flags.toString(16)}).`);
  }
  if (ctx.isCamo && t.width > 1024) warnings.push('Camo detail maps are tiled many times across the weapon; sizes above 1024 add little detail in game.');
  if (ctx.isCamo && t.width < 128) warnings.push('Retail camo detail maps are 128×128; smaller images look blurry.');
  if (t.format === 'RGBA') warnings.push('Uncompressed RGBA uses 4–8× more memory than DXT.');
  return { errors, warnings, info };
}

export function fitToTarget(image: Raster, t: ImageTarget): Raster {
  return image.width === t.width && image.height === t.height ? image : resizeRaster(image, t.width, t.height);
}

/** Encodes the final IWI (v8). Mips are gamma-correct for sRGB-flagged colour maps. */
export function encodeIwiImage(image: Raster, t: ImageTarget): Uint8Array {
  const r = fitToTarget(image, t);
  const gamma = (t.flags & IwiFlags.GAMMA_SRGB) !== 0;
  return writeIwi(r, { format: IWI_OF[t.format], flags: t.flags, mipmaps: t.mipmaps, mipChain: t.mipmaps ? buildMipChain(r, { gammaCorrect: gamma }) : undefined });
}

export function encodeDdsImage(image: Raster, t: Pick<ImageTarget, 'format' | 'mipmaps' | 'width' | 'height'>): Uint8Array {
  const r = image.width === t.width && image.height === t.height ? image : resizeRaster(image, t.width, t.height);
  return writeDds(r, t.format === 'RGBA' ? 'RGBA8' : t.format, { mipmaps: t.mipmaps && isPowerOfTwo(r.width) && isPowerOfTwo(r.height) });
}

/**
 * Builds a menu swatch (the camo preview in the create-a-class menu) from a camo tile:
 * the tile repeated at roughly the retail density with a subtle vignette.
 */
export function buildMenuSwatch(tile: Raster, width = MENU_SWATCH_SIZE.width, height = MENU_SWATCH_SIZE.height, repeats = 2.2): Raster {
  const out = createRaster(width, height);
  const tw = tile.width, th = tile.height;
  const scale = (tw * repeats) / width;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = (x * scale) % tw, v = (y * scale) % th;
      const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
      const s = (xx: number, yy: number, c: number) => tile.data[(((yy % th) * tw + (xx % tw)) * 4) + c];
      const vig = 1 - 0.18 * Math.pow(Math.hypot((x / width - 0.5) * 1.2, (y / height - 0.5) * 1.6), 2);
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const val = s(x0, y0, c) * (1 - fx) * (1 - fy) + s(x0 + 1, y0, c) * fx * (1 - fy) + s(x0, y0 + 1, c) * (1 - fx) * fy + s(x0 + 1, y0 + 1, c) * fx * fy;
        out.data[o + c] = val * vig;
      }
      out.data[o + 3] = 255;
    }
  return out;
}

export function menuSwatchTarget(slot: string, original?: IwiHeader | null): ImageTarget {
  return {
    name: `weapon_camo_menu_${slot}`,
    format: original ? gameFormatOf(original.format) ?? 'DXT5' : 'DXT5',
    flags: original?.flags ?? MENU_SWATCH_FLAGS,
    mipmaps: false,
    width: original?.width ?? MENU_SWATCH_SIZE.width,
    height: original?.height ?? MENU_SWATCH_SIZE.height,
  };
}
