/**
 * Infinity Ward Image (IWI) reader/writer.
 *
 * Layout verified against retail MW2 files (main/iw_07.iwd) and OpenAssetTools:
 *
 *   IW4 (version 8), 32-byte header:
 *     0  char[3]  'IWi'
 *     3  u8       version (8)
 *     4  u32      flags (IMG_FLAG_*)
 *     8  u8       format (IMG_FORMAT_*)
 *     9  u8       unused
 *     10 u16[3]   width, height, depth
 *     16 u32[4]   fileSizeForPicmip[0..3]: file size when the i largest mips are skipped
 *     32 ...      mip data, SMALLEST mip first, largest mip last
 *
 *   IW3 (version 6), 28-byte header: tag, version, u8 format, u8 flags, u16[3] dims, u32[4] sizes.
 *
 * Uncompressed IMG_FORMAT_BITMAP_RGBA is stored in D3DFMT_A8R8G8B8 byte order (B,G,R,A),
 * confirmed by comparing retail bytes with OAT's DDS output masks.
 */
import { BlockFormat, compressedSize, decodeBlocks, encodeBlocks } from './dxt';
import { Raster, buildMipChain, createRaster, isPowerOfTwo } from '../image/raster';

export const IWI_MAGIC = [0x49, 0x57, 0x69]; // 'IWi'

export enum IwiFormat {
  BITMAP_RGBA = 1,
  BITMAP_RGB = 2,
  BITMAP_LUMINANCE_ALPHA = 3,
  BITMAP_LUMINANCE = 4,
  BITMAP_ALPHA = 5,
  WAVELET_RGBA = 6,
  WAVELET_RGB = 7,
  WAVELET_LUMINANCE_ALPHA = 8,
  WAVELET_LUMINANCE = 9,
  WAVELET_ALPHA = 10,
  DXT1 = 11,
  DXT3 = 12,
  DXT5 = 13,
  DXN = 14,
}

export const IwiFlags = {
  NOPICMIP: 0x1,
  NOMIPMAPS: 0x2,
  STREAMING: 0x4,
  LEGACY_NORMALS: 0x8,
  CLAMP_U: 0x10,
  CLAMP_V: 0x20,
  ALPHA_WEIGHTED_COLORS: 0x40,
  DXTC_APPROX_WEIGHTS: 0x80,
  GAMMA_SRGB: 0x100,
  GAMMA_PWL: 0x200,
  MAPTYPE_CUBE: 0x400,
  MAPTYPE_3D: 0x800,
  NORMALMAP: 0x1000,
  INTENSITY_TO_ALPHA: 0x2000,
  DYNAMIC: 0x10000,
  RENDER_TARGET: 0x20000,
  SYSTEMMEM: 0x40000,
} as const;

/** Flags retail MW2 uses on weapon colour maps and camo detail maps. */
export const RETAIL_COLOR_FLAGS = IwiFlags.ALPHA_WEIGHTED_COLORS | IwiFlags.GAMMA_SRGB | IwiFlags.GAMMA_PWL; // 0x340

export interface IwiHeader {
  version: number;
  flags: number;
  format: number;
  width: number;
  height: number;
  depth: number;
  fileSizeForPicmip: number[];
  headerSize: number;
}

export interface IwiImage {
  header: IwiHeader;
  /** mip levels, largest first */
  mips: Raster[];
}

export function formatName(format: number): string {
  return IwiFormat[format] ?? `UNKNOWN_${format}`;
}

function blockFormatOf(format: number): BlockFormat | null {
  switch (format) {
    case IwiFormat.DXT1: return 'DXT1';
    case IwiFormat.DXT3: return 'DXT3';
    case IwiFormat.DXT5: return 'DXT5';
    case IwiFormat.DXN: return 'BC5';
    default: return null;
  }
}

export function bytesPerMip(format: number, w: number, h: number): number {
  const bf = blockFormatOf(format);
  if (bf) return compressedSize(bf, w, h);
  switch (format) {
    case IwiFormat.BITMAP_RGBA: return w * h * 4;
    case IwiFormat.BITMAP_RGB: return w * h * 3;
    case IwiFormat.BITMAP_LUMINANCE_ALPHA: return w * h * 2;
    case IwiFormat.BITMAP_LUMINANCE:
    case IwiFormat.BITMAP_ALPHA: return w * h;
    default: throw new Error(`Unsupported IWI pixel format ${formatName(format)}`);
  }
}

export function isIwi(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x49 && bytes[1] === 0x57 && bytes[2] === 0x69;
}

export function readIwiHeader(bytes: Uint8Array): IwiHeader {
  if (!isIwi(bytes)) throw new Error('Not an IWI file (missing IWi magic)');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[3];
  if (version === 8) {
    if (bytes.length < 32) throw new Error('Truncated IWI header');
    return {
      version,
      flags: dv.getUint32(4, true),
      format: bytes[8],
      width: dv.getUint16(10, true),
      height: dv.getUint16(12, true),
      depth: dv.getUint16(14, true),
      fileSizeForPicmip: [0, 1, 2, 3].map((i) => dv.getUint32(16 + i * 4, true)),
      headerSize: 32,
    };
  }
  if (version === 6 || version === 5) {
    if (bytes.length < 28) throw new Error('Truncated IWI header');
    return {
      version,
      format: bytes[4],
      flags: bytes[5],
      width: dv.getUint16(6, true),
      height: dv.getUint16(8, true),
      depth: dv.getUint16(10, true),
      fileSizeForPicmip: [0, 1, 2, 3].map((i) => dv.getUint32(12 + i * 4, true)),
      headerSize: 28,
    };
  }
  throw new Error(`Unsupported IWI version ${version} (IW3 = 6, IW4 = 8 are supported)`);
}

function decodeMip(format: number, src: Uint8Array, w: number, h: number): Raster {
  const bf = blockFormatOf(format);
  if (bf) return { width: w, height: h, data: decodeBlocks(bf, src, w, h) };
  const out = createRaster(w, h);
  const d = out.data;
  const n = w * h;
  switch (format) {
    case IwiFormat.BITMAP_RGBA:
      for (let i = 0; i < n; i++) {
        d[i * 4] = src[i * 4 + 2];
        d[i * 4 + 1] = src[i * 4 + 1];
        d[i * 4 + 2] = src[i * 4];
        d[i * 4 + 3] = src[i * 4 + 3];
      }
      break;
    case IwiFormat.BITMAP_RGB:
      for (let i = 0; i < n; i++) {
        d[i * 4] = src[i * 3 + 2];
        d[i * 4 + 1] = src[i * 3 + 1];
        d[i * 4 + 2] = src[i * 3];
        d[i * 4 + 3] = 255;
      }
      break;
    case IwiFormat.BITMAP_LUMINANCE_ALPHA:
      for (let i = 0; i < n; i++) {
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = src[i * 2];
        d[i * 4 + 3] = src[i * 2 + 1];
      }
      break;
    case IwiFormat.BITMAP_LUMINANCE:
      for (let i = 0; i < n; i++) {
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = src[i];
        d[i * 4 + 3] = 255;
      }
      break;
    case IwiFormat.BITMAP_ALPHA:
      for (let i = 0; i < n; i++) {
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
        d[i * 4 + 3] = src[i];
      }
      break;
    default:
      throw new Error(`Unsupported IWI pixel format ${formatName(format)}`);
  }
  return out;
}

/** Decode an IWI file. `allMips` = false decodes only the top level (fast path). */
export function readIwi(bytes: Uint8Array, opts: { allMips?: boolean } = {}): IwiImage {
  const header = readIwiHeader(bytes);
  if (header.flags & (IwiFlags.MAPTYPE_CUBE | IwiFlags.MAPTYPE_3D) || header.depth > 1) {
    throw new Error('Cube maps and volume textures are not supported for camo editing');
  }
  if (header.width === 0 || header.height === 0 || header.width > 8192 || header.height > 8192) {
    throw new Error(`Invalid IWI dimensions ${header.width}x${header.height}`);
  }
  const hasMips = !(header.flags & IwiFlags.NOMIPMAPS);
  const levels: { w: number; h: number }[] = [];
  let w = header.width, h = header.height;
  for (;;) {
    levels.push({ w, h });
    if (!hasMips || (w === 1 && h === 1)) break;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  const sizes = levels.map((l) => bytesPerMip(header.format, l.w, l.h));
  const total = sizes.reduce((a, b) => a + b, 0);
  const available = bytes.length - header.headerSize;
  if (available < total) {
    // Some converters truncate small mips; accept files that hold at least the top mip at the end.
    if (available < sizes[0]) throw new Error(`Truncated IWI data: expected ${total} bytes, found ${available}`);
  }
  // Data is smallest-first, so the largest mip is at the end of the file.
  const mips: Raster[] = [];
  let end = bytes.length;
  for (let i = 0; i < levels.length; i++) {
    const start = end - sizes[i];
    if (start < header.headerSize) break;
    mips.push(decodeMip(header.format, bytes.subarray(start, end), levels[i].w, levels[i].h));
    end = start;
    if (!opts.allMips) break;
  }
  return { header, mips };
}

export interface IwiWriteOptions {
  format: IwiFormat.DXT1 | IwiFormat.DXT3 | IwiFormat.DXT5 | IwiFormat.BITMAP_RGBA;
  flags?: number;
  mipmaps?: boolean;
  /** Pre-built mip chain (largest first). Generated with a box filter when omitted. */
  mipChain?: Raster[];
  gammaCorrectMips?: boolean;
}

function encodeMip(format: number, r: Raster): Uint8Array {
  const bf = blockFormatOf(format);
  if (bf) return encodeBlocks(bf, r.data, r.width, r.height);
  if (format === IwiFormat.BITMAP_RGBA) {
    const out = new Uint8Array(r.width * r.height * 4);
    for (let i = 0; i < r.width * r.height; i++) {
      out[i * 4] = r.data[i * 4 + 2];
      out[i * 4 + 1] = r.data[i * 4 + 1];
      out[i * 4 + 2] = r.data[i * 4];
      out[i * 4 + 3] = r.data[i * 4 + 3];
    }
    return out;
  }
  throw new Error(`Cannot encode IWI format ${formatName(format)}`);
}

/** Write an IW4 (version 8) IWI file. */
export function writeIwi(image: Raster, opts: IwiWriteOptions): Uint8Array {
  if (image.width > 4096 || image.height > 4096) throw new Error('IW4 textures larger than 4096 are not supported');
  const blockFmt = blockFormatOf(opts.format);
  if (blockFmt && (image.width % 4 !== 0 || image.height % 4 !== 0) && (image.width > 2 || image.height > 2)) {
    throw new Error(`DXT textures need dimensions divisible by 4 (got ${image.width}x${image.height})`);
  }
  const mipmaps = opts.mipmaps ?? true;
  let flags = opts.flags ?? RETAIL_COLOR_FLAGS;
  if (!mipmaps) flags |= IwiFlags.NOMIPMAPS;
  else flags &= ~IwiFlags.NOMIPMAPS;
  if (mipmaps && (!isPowerOfTwo(image.width) || !isPowerOfTwo(image.height))) {
    throw new Error(`Mipmapped textures must be power-of-two (got ${image.width}x${image.height})`);
  }
  const chain = mipmaps ? opts.mipChain ?? buildMipChain(image, { gammaCorrect: opts.gammaCorrectMips }) : [image];
  const encoded = chain.map((m) => encodeMip(opts.format, m));
  const dataSize = encoded.reduce((a, b) => a + b.length, 0);
  const headerSize = 32;
  const out = new Uint8Array(headerSize + dataSize);
  const dv = new DataView(out.buffer);
  out[0] = 0x49; out[1] = 0x57; out[2] = 0x69; out[3] = 8;
  dv.setUint32(4, flags >>> 0, true);
  out[8] = opts.format;
  out[9] = 0;
  dv.setUint16(10, image.width, true);
  dv.setUint16(12, image.height, true);
  dv.setUint16(14, 1, true);
  // fileSizeForPicmip[i] = header + all mips except the i largest
  for (let i = 0; i < 4; i++) {
    let size = headerSize;
    if (!mipmaps) size = headerSize + dataSize;
    else for (let m = Math.min(i, encoded.length - 1); m < encoded.length; m++) size += encoded[m].length;
    dv.setUint32(16 + i * 4, size, true);
  }
  // smallest mip first
  let off = headerSize;
  for (let m = encoded.length - 1; m >= 0; m--) {
    out.set(encoded[m], off);
    off += encoded[m].length;
  }
  return out;
}

/** Inspect an IWI without decoding pixels; used for validation reports. */
export function describeIwi(bytes: Uint8Array): string {
  const h = readIwiHeader(bytes);
  return `IWI v${h.version} ${formatName(h.format)} ${h.width}x${h.height} flags=0x${h.flags.toString(16)}`;
}

export { compressedSize };
