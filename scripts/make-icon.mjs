// Renders the app icon (an orange / black stripe camo tile in a rounded square) to
// resources/icon.png (window icon) and build/icon.png (installer; electron-builder converts it).
// Pure Node: a tiny PNG writer and value noise, no dependencies.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const S = 512;

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hash = (x, y) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const smooth = (t) => t * t * (3 - 2 * t);
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = smooth(x - xi), fy = smooth(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.15;

const ORANGE = [255, 122, 26], DEEP = [194, 65, 12], DARK = [20, 21, 24], RIM = [12, 13, 15];
const rgba = Buffer.alloc(S * S * 4);
const R = 104; // corner radius
const SS = 4; // supersampling for smooth edges
for (let y = 0; y < S; y++)
  for (let x = 0; x < S; x++) {
    let acc = [0, 0, 0], cover = 0;
    for (let sy = 0; sy < SS; sy++)
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS, py = y + (sy + 0.5) / SS;
        // rounded square
        const qx = Math.max(Math.abs(px - S / 2) - (S / 2 - 24 - R), 0), qy = Math.max(Math.abs(py - S / 2) - (S / 2 - 24 - R), 0);
        const dist = Math.hypot(qx, qy) - R;
        if (dist > 0) continue;
        cover++;
        let col;
        if (dist > -14) col = RIM;
        else {
          // diagonal tiger stripes warped by noise
          const u = px / S, v = py / S;
          const warp = fbm(u * 5, v * 5) * 2.4;
          const s = Math.sin((u * 1.2 + v * 2.6) * 9 + warp * 3);
          const n = fbm(u * 9 + 3, v * 9 + 7);
          col = s > 0.35 ? DARK : s > 0.05 && n > 0.45 ? DEEP : ORANGE;
        }
        acc = acc.map((a, i) => a + col[i]);
      }
    const o = (y * S + x) * 4;
    if (!cover) continue;
    rgba[o] = acc[0] / cover;
    rgba[o + 1] = acc[1] / cover;
    rgba[o + 2] = acc[2] / cover;
    rgba[o + 3] = (cover / (SS * SS)) * 255;
  }

const bytes = png(S, S, rgba);
for (const p of ['resources/icon.png', 'build/icon.png']) {
  mkdirSync(dirname(join(ROOT, p)), { recursive: true });
  writeFileSync(join(ROOT, p), bytes);
}
console.log(`icon written (${bytes.length} bytes)`);
