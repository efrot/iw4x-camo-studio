/**
 * Truevision TGA reader (types 1, 2, 3, 9, 10, 11; 8/15/16/24/32 bit; RLE; colour-mapped)
 * and writer (32-bit uncompressed, top-left origin).
 */
import { Raster, createRaster } from '../image/raster';

export function looksLikeTga(bytes: Uint8Array): boolean {
  if (bytes.length < 18) return false;
  const cmapType = bytes[1];
  const type = bytes[2];
  const bpp = bytes[16];
  const w = bytes[12] | (bytes[13] << 8);
  const h = bytes[14] | (bytes[15] << 8);
  return (cmapType === 0 || cmapType === 1) && [1, 2, 3, 9, 10, 11].includes(type) && [8, 15, 16, 24, 32].includes(bpp) && w > 0 && h > 0;
}

export function readTga(bytes: Uint8Array): Raster {
  if (bytes.length < 18) throw new Error('Truncated TGA header');
  const idLen = bytes[0];
  const cmapType = bytes[1];
  const type = bytes[2];
  const cmapFirst = bytes[3] | (bytes[4] << 8);
  const cmapLen = bytes[5] | (bytes[6] << 8);
  const cmapBits = bytes[7];
  const width = bytes[12] | (bytes[13] << 8);
  const height = bytes[14] | (bytes[15] << 8);
  const bpp = bytes[16];
  const desc = bytes[17];
  if (!width || !height) throw new Error('Invalid TGA dimensions');
  if (![1, 2, 3, 9, 10, 11].includes(type)) throw new Error(`Unsupported TGA image type ${type}`);
  let off = 18 + idLen;
  let palette: Uint8Array | null = null;
  const readColor = (src: Uint8Array, o: number, bits: number, out: Uint8ClampedArray, d: number) => {
    if (bits === 32) { out[d] = src[o + 2]; out[d + 1] = src[o + 1]; out[d + 2] = src[o]; out[d + 3] = src[o + 3]; }
    else if (bits === 24) { out[d] = src[o + 2]; out[d + 1] = src[o + 1]; out[d + 2] = src[o]; out[d + 3] = 255; }
    else if (bits === 16 || bits === 15) {
      const v = src[o] | (src[o + 1] << 8);
      out[d] = (((v >> 10) & 31) * 255) / 31;
      out[d + 1] = (((v >> 5) & 31) * 255) / 31;
      out[d + 2] = ((v & 31) * 255) / 31;
      out[d + 3] = bits === 16 && (desc & 15) ? (v & 0x8000 ? 255 : 0) : 255;
    } else if (bits === 8) { out[d] = out[d + 1] = out[d + 2] = src[o]; out[d + 3] = 255; }
  };
  if (cmapType === 1) {
    const entry = Math.ceil(cmapBits / 8);
    palette = bytes.subarray(off, off + cmapLen * entry);
    off += cmapLen * entry;
  }
  const pixelBytes = Math.ceil(bpp / 8);
  const n = width * height;
  // decode into a flat raw pixel array first
  let raw: Uint8Array;
  if (type >= 9) {
    raw = new Uint8Array(n * pixelBytes);
    let p = 0;
    while (p < n) {
      if (off >= bytes.length) throw new Error('Truncated TGA RLE data');
      const hdr = bytes[off++];
      const count = (hdr & 127) + 1;
      if (hdr & 128) {
        const px = bytes.subarray(off, off + pixelBytes);
        off += pixelBytes;
        for (let i = 0; i < count && p < n; i++, p++) raw.set(px, p * pixelBytes);
      } else {
        const len = count * pixelBytes;
        raw.set(bytes.subarray(off, off + len).subarray(0, Math.min(len, (n - p) * pixelBytes)), p * pixelBytes);
        off += len;
        p += count;
      }
    }
  } else {
    if (off + n * pixelBytes > bytes.length) throw new Error('Truncated TGA data');
    raw = bytes.subarray(off, off + n * pixelBytes);
  }
  const out = createRaster(width, height);
  const topDown = (desc & 0x20) !== 0;
  const rightToLeft = (desc & 0x10) !== 0;
  for (let y = 0; y < height; y++) {
    const sy = topDown ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const sx = rightToLeft ? width - 1 - x : x;
      const s = (sy * width + sx) * pixelBytes;
      const d = (y * width + x) * 4;
      if (type === 1 || type === 9) {
        if (!palette) throw new Error('Colour-mapped TGA without palette');
        const idx = (pixelBytes === 2 ? raw[s] | (raw[s + 1] << 8) : raw[s]) - cmapFirst;
        const entry = Math.ceil(cmapBits / 8);
        readColor(palette, Math.max(0, idx) * entry, cmapBits, out.data, d);
      } else if (type === 3 || type === 11) {
        out.data[d] = out.data[d + 1] = out.data[d + 2] = raw[s];
        out.data[d + 3] = pixelBytes === 2 ? raw[s + 1] : 255;
      } else {
        readColor(raw, s, bpp, out.data, d);
      }
    }
  }
  return out;
}

export function writeTga(image: Raster): Uint8Array {
  const out = new Uint8Array(18 + image.width * image.height * 4);
  out[2] = 2;
  out[12] = image.width & 255; out[13] = image.width >> 8;
  out[14] = image.height & 255; out[15] = image.height >> 8;
  out[16] = 32;
  out[17] = 0x28; // top-left origin, 8 alpha bits
  for (let i = 0; i < image.width * image.height; i++) {
    out[18 + i * 4] = image.data[i * 4 + 2];
    out[18 + i * 4 + 1] = image.data[i * 4 + 1];
    out[18 + i * 4 + 2] = image.data[i * 4];
    out[18 + i * 4 + 3] = image.data[i * 4 + 3];
  }
  return out;
}
