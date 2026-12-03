/**
 * Image decoding for every supported input format. Decoders that must not premultiply alpha
 * (PNG, TGA, DDS, IWI, TIFF, PSD) use our own code; JPEG/WebP/GIF/BMP/SVG use the browser.
 */
import * as UTIF from 'utif2';
import { sniff, type SniffedKind } from '@shared/formats/sniff';
import { decodePng } from '@shared/formats/png';
import { readTga } from '@shared/formats/tga';
import { readDds } from '@shared/formats/dds';
import { readIwi, describeIwi, readIwiHeader, type IwiHeader } from '@shared/formats/iwi';
import { flattenPsd } from '@shared/document/psd';
import type { PixelBuffer } from '@shared/document/composite';
import { api } from '../lib/api';

export const MAX_IMAGE_SIZE = 8192;

const MIME: Partial<Record<SniffedKind, string>> = { jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml' };

function check(b: PixelBuffer, name: string): PixelBuffer {
  if (b.width < 1 || b.height < 1) throw new Error(`${name} has no pixels`);
  if (b.width > MAX_IMAGE_SIZE || b.height > MAX_IMAGE_SIZE) throw new Error(`${name} is ${b.width}×${b.height}; the maximum is ${MAX_IMAGE_SIZE}×${MAX_IMAGE_SIZE}`);
  return b;
}

async function browserDecode(bytes: Uint8Array, kind: SniffedKind, name: string): Promise<PixelBuffer> {
  const blob = new Blob([bytes as BlobPart], { type: MIME[kind] ?? 'application/octet-stream' });
  let w: number, h: number;
  let draw: (ctx: OffscreenCanvasRenderingContext2D) => void;
  if (kind === 'svg') {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      w = img.naturalWidth || 1024;
      h = img.naturalHeight || 1024;
      // vector art: rasterise at a useful resolution
      const s = Math.max(1, Math.min(4, 1024 / Math.max(w, h)));
      w = Math.round(w * s);
      h = Math.round(h * s);
      draw = (ctx) => ctx.drawImage(img, 0, 0, w, h);
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      draw(ctx);
      return check({ width: w, height: h, data: ctx.getImageData(0, 0, w, h).data }, name);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  w = bmp.width;
  h = bmp.height;
  check({ width: w, height: h, data: new Uint8ClampedArray(0) }, name);
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

function tiffDecode(bytes: Uint8Array, name: string): PixelBuffer {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new Error(`${name}: no image in TIFF`);
  const ifd = ifds[0];
  const w = Number((ifd.t256 as number[] | undefined)?.[0] ?? 0), h = Number((ifd.t257 as number[] | undefined)?.[0] ?? 0);
  check({ width: w, height: h, data: new Uint8ClampedArray(0) }, name);
  UTIF.decodeImage(buf, ifd);
  const rgba = UTIF.toRGBA8(ifd);
  return { width: ifd.width, height: ifd.height, data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength) };
}

export interface DecodedImage {
  buffer: PixelBuffer;
  kind: SniffedKind;
  label: string;
  /** extra details, e.g. IWI format */
  info?: string;
  iwiHeader?: IwiHeader;
}

/** Decode any supported flat image (layered PSDs are flattened here; use importers for layers). */
export async function decodeImage(bytes: Uint8Array, name: string): Promise<DecodedImage> {
  const s = sniff(bytes, name);
  switch (s.kind) {
    case 'png': return { buffer: check(decodePng(bytes), name), kind: s.kind, label: s.label };
    case 'tga': return { buffer: check(readTga(bytes), name), kind: s.kind, label: s.label };
    case 'dds': {
      const d = readDds(bytes);
      return { buffer: check(d.mips[0], name), kind: s.kind, label: s.label, info: `${d.info.format}, ${d.info.mipCount} mips` };
    }
    case 'iwi': {
      const img = readIwi(bytes);
      return { buffer: check(img.mips[0], name), kind: s.kind, label: s.label, info: describeIwi(bytes), iwiHeader: readIwiHeader(bytes) };
    }
    case 'tiff': return { buffer: tiffDecode(bytes, name), kind: s.kind, label: s.label };
    case 'psd':
    case 'psb': return { buffer: check(flattenPsd(bytes), name), kind: s.kind, label: s.label };
    case 'jpeg':
    case 'webp':
    case 'gif':
    case 'bmp':
    case 'svg':
      return { buffer: await browserDecode(bytes, s.kind, name), kind: s.kind, label: s.label };
    default:
      throw new Error(`${name} is not a supported image (${s.label})`);
  }
}

// ---------------------------------------------------------------- game images

const gameCache = new Map<string, Promise<{ buffer: PixelBuffer; header: IwiHeader | null; source: string } | null>>();

/** Loads and decodes an image from the game (IWDs, or OAT dump for zone-only images). */
export function loadGameImage(name: string, opts: { includeOverrides?: boolean } = {}): Promise<{ buffer: PixelBuffer; header: IwiHeader | null; source: string } | null> {
  const key = `${name}|${opts.includeOverrides ? 1 : 0}`;
  let p = gameCache.get(key);
  if (!p) {
    p = (async () => {
      const r = await api.game.image(name, { includeOverrides: opts.includeOverrides });
      if (!r) return null;
      if (r.kind === 'iwi') {
        const img = readIwi(r.bytes);
        return { buffer: img.mips[0], header: img.header, source: r.source };
      }
      const d = readDds(r.bytes);
      return { buffer: d.mips[0], header: null, source: r.source };
    })().catch(() => null);
    gameCache.set(key, p);
  }
  return p;
}

export function clearGameImageCache(): void {
  gameCache.clear();
}

/** RGBA buffer → data URL (for thumbnails). */
export function bufferToDataUrl(b: PixelBuffer, maxSize = 128): string {
  const s = Math.min(1, maxSize / Math.max(b.width, b.height));
  const w = Math.max(1, Math.round(b.width * s)), h = Math.max(1, Math.round(b.height * s));
  const src = document.createElement('canvas');
  src.width = b.width;
  src.height = b.height;
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(b.data), b.width, b.height), 0, 0);
  if (s === 1) return src.toDataURL();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c.toDataURL();
}

/** Encode a canvas-free PNG blob URL for previews. */
export function bufferToCanvas(b: PixelBuffer): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = b.width;
  c.height = b.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(b.data), b.width, b.height), 0, 0);
  return c;
}
