/**
 * Minimal, dependency-light PNG codec for environments without a DOM
 * (main process, workers, tests). The renderer prefers the browser's native decoder.
 * Decodes non-interlaced and Adam7-interlaced PNGs with bit depth 1-16, all colour types.
 */
import { unzlibSync, zlibSync } from 'fflate';
import { Raster, createRaster } from '../image/raster';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array, crc = 0): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && SIG.every((v, i) => bytes[i] === v);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(bytes: Uint8Array): Raster {
  if (!isPng(bytes)) throw new Error('Not a PNG file');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8;
  let width = 0, height = 0, depth = 0, ctype = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (off + 12 + len > bytes.length) throw new Error('Truncated PNG chunk');
    if (type === 'IHDR') {
      width = dv.getUint32(off + 8);
      height = dv.getUint32(off + 12);
      depth = bytes[off + 16];
      ctype = bytes[off + 17];
      interlace = bytes[off + 20];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!width || !height) throw new Error('PNG missing IHDR');
  if (width * height > 16384 * 16384) throw new Error('PNG too large');
  const total = idat.reduce((a, b) => a + b.length, 0);
  const comp = new Uint8Array(total);
  let p = 0;
  for (const c of idat) { comp.set(c, p); p += c.length; }
  const raw = unzlibSync(comp);
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[ctype];
  if (!channels) throw new Error(`Unsupported PNG colour type ${ctype}`);
  const bitsPP = channels * depth;
  const bpp = Math.max(1, bitsPP >> 3);
  const out = createRaster(width, height);

  const passes = interlace
    ? [
        [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]];
  let rp = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((width - x0) / dx);
    const ph = Math.ceil((height - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const stride = Math.ceil((pw * bitsPP) / 8);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < ph; y++) {
      const filter = raw[rp++];
      const line = raw.slice(rp, rp + stride);
      rp += stride;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? line[i - bpp] : 0;
        const b = prev[i];
        const c = i >= bpp ? prev[i - bpp] : 0;
        switch (filter) {
          case 1: line[i] = (line[i] + a) & 255; break;
          case 2: line[i] = (line[i] + b) & 255; break;
          case 3: line[i] = (line[i] + ((a + b) >> 1)) & 255; break;
          case 4: line[i] = (line[i] + paeth(a, b, c)) & 255; break;
        }
      }
      prev = line;
      const sample = (idx: number): number => {
        if (depth === 8) return line[idx];
        if (depth === 16) return line[idx * 2];
        const bitPos = idx * depth;
        const byte = line[bitPos >> 3];
        const shift = 8 - depth - (bitPos & 7);
        return (byte >> shift) & ((1 << depth) - 1);
      };
      const maxv = depth === 16 ? 255 : (1 << Math.min(depth, 8)) - 1;
      for (let x = 0; x < pw; x++) {
        const ox = x0 + x * dx, oy = y0 + y * dy;
        const d = (oy * width + ox) * 4;
        const s = x * channels;
        const norm = (v: number) => (depth === 16 || depth === 8 ? v : Math.round((v * 255) / maxv));
        switch (ctype) {
          case 0: {
            const v = norm(sample(s));
            out.data[d] = out.data[d + 1] = out.data[d + 2] = v;
            out.data[d + 3] = 255;
            if (trns && trns.length >= 2) {
              const tv = (trns[0] << 8) | trns[1];
              const rawv = depth === 16 ? (line[s * 2] << 8) | line[s * 2 + 1] : sample(s);
              if (rawv === tv) out.data[d + 3] = 0;
            }
            break;
          }
          case 2:
            out.data[d] = norm(sample(s)); out.data[d + 1] = norm(sample(s + 1)); out.data[d + 2] = norm(sample(s + 2)); out.data[d + 3] = 255;
            break;
          case 3: {
            const idx = sample(s);
            if (!palette) throw new Error('Indexed PNG without palette');
            out.data[d] = palette[idx * 3]; out.data[d + 1] = palette[idx * 3 + 1]; out.data[d + 2] = palette[idx * 3 + 2];
            out.data[d + 3] = trns && idx < trns.length ? trns[idx] : 255;
            break;
          }
          case 4: {
            const v = norm(sample(s));
            out.data[d] = out.data[d + 1] = out.data[d + 2] = v;
            out.data[d + 3] = norm(sample(s + 1));
            break;
          }
          case 6:
            out.data[d] = norm(sample(s)); out.data[d + 1] = norm(sample(s + 1)); out.data[d + 2] = norm(sample(s + 2)); out.data[d + 3] = norm(sample(s + 3));
            break;
        }
      }
    }
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function encodePng(image: Raster, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6): Uint8Array {
  const { width, height, data } = image;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    // filter type 1 (sub) — good for photographic & noisy content and cheap
    raw[y * (stride + 1)] = 1;
    const row = y * stride;
    const o = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      raw[o + i] = (data[row + i] - (i >= 4 ? data[row + i - 4] : 0)) & 255;
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const parts = [new Uint8Array(SIG), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level })), chunk('IEND', new Uint8Array(0))];
  const len = parts.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(len);
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  return out;
}
