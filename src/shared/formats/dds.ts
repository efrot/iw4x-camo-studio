/**
 * DirectDraw Surface reader/writer (2D textures only).
 * Reads DXT1/3/5, ATI1/BC4, ATI2/BC5, DX10 BC1-5 and uncompressed RGB(A)/luminance via bit masks.
 * Writes DXT1/DXT3/DXT5 and A8R8G8B8 with full mip chains (largest first, as DDS requires).
 */
import { BlockFormat, compressedSize, decodeBlocks, encodeBlocks } from './dxt';
import { Raster, buildMipChain, createRaster, isPowerOfTwo } from '../image/raster';

const DDS_MAGIC = 0x20534444; // 'DDS '
const DDSD_CAPS = 0x1, DDSD_HEIGHT = 0x2, DDSD_WIDTH = 0x4, DDSD_PITCH = 0x8, DDSD_PIXELFORMAT = 0x1000;
const DDSD_MIPMAPCOUNT = 0x20000, DDSD_LINEARSIZE = 0x80000;
const DDPF_ALPHAPIXELS = 0x1, DDPF_FOURCC = 0x4, DDPF_RGB = 0x40, DDPF_LUMINANCE = 0x20000, DDPF_ALPHA = 0x2;
const DDSCAPS_COMPLEX = 0x8, DDSCAPS_TEXTURE = 0x1000, DDSCAPS_MIPMAP = 0x400000;
const DDSCAPS2_CUBEMAP = 0x200, DDSCAPS2_VOLUME = 0x200000;

export type DdsWriteFormat = 'DXT1' | 'DXT3' | 'DXT5' | 'RGBA8';

export interface DdsInfo {
  width: number;
  height: number;
  mipCount: number;
  format: string;
}

export interface DdsImage {
  info: DdsInfo;
  mips: Raster[];
}

export function isDds(bytes: Uint8Array): boolean {
  return bytes.length >= 128 && bytes[0] === 0x44 && bytes[1] === 0x44 && bytes[2] === 0x53 && bytes[3] === 0x20;
}

function fourcc(s: string): number {
  return s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24);
}

function maskShift(mask: number): { shift: number; bits: number } {
  if (!mask) return { shift: 0, bits: 0 };
  let shift = 0;
  while (((mask >>> shift) & 1) === 0) shift++;
  let bits = 0;
  while (((mask >>> (shift + bits)) & 1) === 1) bits++;
  return { shift, bits };
}

export function readDds(bytes: Uint8Array, opts: { allMips?: boolean } = {}): DdsImage {
  if (!isDds(bytes)) throw new Error('Not a DDS file (missing DDS magic)');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = dv.getUint32(12, true);
  const width = dv.getUint32(16, true);
  const mipCountRaw = dv.getUint32(28, true);
  const pfFlags = dv.getUint32(80, true);
  const fcc = dv.getUint32(84, true);
  const bitCount = dv.getUint32(88, true);
  const rMask = dv.getUint32(92, true), gMask = dv.getUint32(96, true), bMask = dv.getUint32(100, true), aMask = dv.getUint32(104, true);
  const caps2 = dv.getUint32(112, true);
  if (caps2 & (DDSCAPS2_CUBEMAP | DDSCAPS2_VOLUME)) throw new Error('Cube map / volume DDS files are not supported');
  if (!width || !height || width > 16384 || height > 16384) throw new Error(`Invalid DDS dimensions ${width}x${height}`);
  let offset = 128;
  let block: BlockFormat | null = null;
  let formatName = '';
  if (pfFlags & DDPF_FOURCC) {
    switch (fcc) {
      case fourcc('DXT1'): block = 'DXT1'; break;
      case fourcc('DXT2'): case fourcc('DXT3'): block = 'DXT3'; break;
      case fourcc('DXT4'): case fourcc('DXT5'): block = 'DXT5'; break;
      case fourcc('ATI1'): case fourcc('BC4U'): block = 'BC4'; break;
      case fourcc('ATI2'): case fourcc('BC5U'): block = 'BC5'; break;
      case fourcc('DX10'): {
        const dxgi = dv.getUint32(128, true);
        offset = 148;
        const map: Record<number, BlockFormat | 'RGBA8' | 'BGRA8'> = {
          71: 'DXT1', 72: 'DXT1', 74: 'DXT3', 75: 'DXT3', 77: 'DXT5', 78: 'DXT5', 80: 'BC4', 83: 'BC5',
          28: 'RGBA8', 29: 'RGBA8', 87: 'BGRA8', 91: 'BGRA8',
        };
        const f = map[dxgi];
        if (!f) throw new Error(`Unsupported DX10 DDS format (DXGI ${dxgi})`);
        if (f === 'RGBA8' || f === 'BGRA8') {
          formatName = f;
          return readUncompressed(bytes, offset, width, height, mipCountRaw, 32,
            f === 'RGBA8' ? 0xff : 0xff0000, 0xff00, f === 'RGBA8' ? 0xff0000 : 0xff, 0xff000000, true, formatName, opts);
        }
        block = f;
        break;
      }
      default: {
        const s = String.fromCharCode(fcc & 255, (fcc >> 8) & 255, (fcc >> 16) & 255, (fcc >> 24) & 255);
        throw new Error(`Unsupported DDS compression '${s}'`);
      }
    }
    formatName = block;
    const mips: Raster[] = [];
    let w = width, h = height;
    const count = Math.max(1, mipCountRaw);
    for (let i = 0; i < count; i++) {
      const size = compressedSize(block, w, h);
      if (offset + size > bytes.length) {
        if (i === 0) throw new Error('Truncated DDS data');
        break;
      }
      if (i === 0 || opts.allMips) mips.push({ width: w, height: h, data: decodeBlocks(block, bytes.subarray(offset, offset + size), w, h) });
      offset += size;
      if (!opts.allMips) break;
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }
    return { info: { width, height, mipCount: count, format: formatName }, mips };
  }
  if (pfFlags & (DDPF_RGB | DDPF_LUMINANCE | DDPF_ALPHA)) {
    const hasAlpha = (pfFlags & (DDPF_ALPHAPIXELS | DDPF_ALPHA)) !== 0;
    formatName = `${bitCount}-bit ${pfFlags & DDPF_LUMINANCE ? 'L' : pfFlags & DDPF_RGB ? 'RGB' : 'A'}${hasAlpha ? 'A' : ''}`;
    return readUncompressed(bytes, offset, width, height, mipCountRaw, bitCount, rMask, gMask, bMask, hasAlpha ? aMask : 0, hasAlpha, formatName, opts, (pfFlags & DDPF_LUMINANCE) !== 0, (pfFlags & DDPF_ALPHA) !== 0 && !(pfFlags & DDPF_RGB));
  }
  throw new Error('Unsupported DDS pixel format');
}

function readUncompressed(
  bytes: Uint8Array, offset: number, width: number, height: number, mipCountRaw: number, bitCount: number,
  rMask: number, gMask: number, bMask: number, aMask: number, hasAlpha: boolean, formatName: string,
  opts: { allMips?: boolean }, luminance = false, alphaOnly = false,
): DdsImage {
  const bpp = bitCount / 8;
  if (![1, 2, 3, 4].includes(bpp)) throw new Error(`Unsupported DDS bit depth ${bitCount}`);
  const rs = maskShift(rMask), gs = maskShift(gMask), bs = maskShift(bMask), as = maskShift(aMask);
  const scale = (v: number, bits: number) => (bits === 0 ? 255 : bits >= 8 ? v >>> (bits - 8) : Math.round((v * 255) / ((1 << bits) - 1)));
  const mips: Raster[] = [];
  let w = width, h = height;
  const count = Math.max(1, mipCountRaw);
  for (let m = 0; m < count; m++) {
    const size = w * h * bpp;
    if (offset + size > bytes.length) {
      if (m === 0) throw new Error('Truncated DDS data');
      break;
    }
    if (m === 0 || opts.allMips) {
      const out = createRaster(w, h);
      for (let i = 0; i < w * h; i++) {
        let v = 0;
        for (let b = 0; b < bpp; b++) v |= bytes[offset + i * bpp + b] << (8 * b);
        v >>>= 0;
        const o = i * 4;
        if (alphaOnly) {
          out.data[o] = out.data[o + 1] = out.data[o + 2] = 255;
          out.data[o + 3] = scale((v & aMask) >>> as.shift, as.bits);
          continue;
        }
        const r = scale((v & rMask) >>> rs.shift, rs.bits);
        out.data[o] = r;
        out.data[o + 1] = luminance ? r : scale((v & gMask) >>> gs.shift, gs.bits);
        out.data[o + 2] = luminance ? r : scale((v & bMask) >>> bs.shift, bs.bits);
        out.data[o + 3] = hasAlpha && aMask ? scale((v & aMask) >>> as.shift, as.bits) : 255;
      }
      mips.push(out);
    }
    offset += size;
    if (!opts.allMips) break;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  return { info: { width, height, mipCount: count, format: formatName }, mips };
}

export function writeDds(image: Raster, format: DdsWriteFormat, opts: { mipmaps?: boolean; mipChain?: Raster[] } = {}): Uint8Array {
  const mipmaps = opts.mipmaps ?? true;
  if (mipmaps && (!isPowerOfTwo(image.width) || !isPowerOfTwo(image.height))) {
    throw new Error(`Mipmapped textures must be power-of-two (got ${image.width}x${image.height})`);
  }
  const chain = mipmaps ? opts.mipChain ?? buildMipChain(image) : [image];
  const parts = chain.map((m) => {
    if (format === 'RGBA8') {
      const out = new Uint8Array(m.width * m.height * 4);
      for (let i = 0; i < m.width * m.height; i++) {
        out[i * 4] = m.data[i * 4 + 2];
        out[i * 4 + 1] = m.data[i * 4 + 1];
        out[i * 4 + 2] = m.data[i * 4];
        out[i * 4 + 3] = m.data[i * 4 + 3];
      }
      return out;
    }
    return encodeBlocks(format, m.data, m.width, m.height);
  });
  const dataSize = parts.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(128 + dataSize);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, DDS_MAGIC, true);
  dv.setUint32(4, 124, true);
  let flags = DDSD_CAPS | DDSD_HEIGHT | DDSD_WIDTH | DDSD_PIXELFORMAT;
  if (mipmaps) flags |= DDSD_MIPMAPCOUNT;
  flags |= format === 'RGBA8' ? DDSD_PITCH : DDSD_LINEARSIZE;
  dv.setUint32(8, flags, true);
  dv.setUint32(12, image.height, true);
  dv.setUint32(16, image.width, true);
  dv.setUint32(20, format === 'RGBA8' ? image.width * 4 : parts[0].length, true);
  dv.setUint32(28, chain.length, true);
  dv.setUint32(76, 32, true);
  if (format === 'RGBA8') {
    dv.setUint32(80, DDPF_RGB | DDPF_ALPHAPIXELS, true);
    dv.setUint32(88, 32, true);
    dv.setUint32(92, 0x00ff0000, true);
    dv.setUint32(96, 0x0000ff00, true);
    dv.setUint32(100, 0x000000ff, true);
    dv.setUint32(104, 0xff000000, true);
  } else {
    dv.setUint32(80, DDPF_FOURCC, true);
    dv.setUint32(84, fourcc(format), true);
  }
  let caps = DDSCAPS_TEXTURE;
  if (mipmaps && chain.length > 1) caps |= DDSCAPS_COMPLEX | DDSCAPS_MIPMAP;
  dv.setUint32(108, caps, true);
  let off = 128;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function describeDds(bytes: Uint8Array): DdsInfo {
  return readDds(bytes).info;
}
