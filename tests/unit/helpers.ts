import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeUnzip } from '../../src/shared/formats/zip';
import { Raster, createRaster } from '../../src/shared/image/raster';

/** Real MW2 install used for asset-backed tests; tests skip when it is absent. */
export const GAME_DIR = process.env.IW4X_GAME_DIR ?? 'C:/SteamLibrary/steamapps/common/Call of Duty Modern Warfare 2';
export const HAS_GAME = existsSync(join(GAME_DIR, 'main', 'iw_07.iwd'));

export function readFromIwd(iwd: string, entry: string): Uint8Array {
  const bytes = new Uint8Array(readFileSync(join(GAME_DIR, 'main', iwd)));
  const { files } = safeUnzip(bytes, (p) => p.toLowerCase() === entry.toLowerCase());
  const data = files.get(entry);
  if (!data) throw new Error(`${entry} not in ${iwd}`);
  return data;
}

/** Deterministic test pattern with gradients, hard edges and varying alpha. */
export function testPattern(w: number, h: number, alpha = true): Raster {
  const r = createRaster(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      r.data[i] = (x * 255) / (w - 1);
      r.data[i + 1] = (y * 255) / (h - 1);
      r.data[i + 2] = ((x >> 3) + (y >> 3)) & 1 ? 220 : 30;
      r.data[i + 3] = alpha ? ((x + y) * 255) / (w + h - 2) : 255;
    }
  return r;
}
