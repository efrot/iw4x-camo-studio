import { describe, expect, it } from 'vitest';
import { decodeBlocks, encodeBlocks } from '../../src/shared/formats/dxt';
import { IwiFlags, IwiFormat, RETAIL_COLOR_FLAGS, readIwi, readIwiHeader, writeIwi } from '../../src/shared/formats/iwi';
import { readDds, writeDds } from '../../src/shared/formats/dds';
import { readTga, writeTga } from '../../src/shared/formats/tga';
import { decodePng, encodePng } from '../../src/shared/formats/png';
import { sniff } from '../../src/shared/formats/sniff';
import { buildMipChain, createRaster, rasterError } from '../../src/shared/image/raster';
import { HAS_GAME, readFromIwd, testPattern } from './helpers';

describe('DXT block codec', () => {
  it('round-trips a solid colour block exactly enough', () => {
    const r = createRaster(4, 4, [200, 100, 50, 255]);
    const enc = encodeBlocks('DXT1', r.data, 4, 4);
    expect(enc.length).toBe(8);
    const dec = decodeBlocks('DXT1', enc, 4, 4);
    for (let i = 0; i < 16; i++) {
      expect(Math.abs(dec[i * 4] - 200)).toBeLessThanOrEqual(4);
      expect(Math.abs(dec[i * 4 + 1] - 100)).toBeLessThanOrEqual(2);
      expect(Math.abs(dec[i * 4 + 2] - 50)).toBeLessThanOrEqual(4);
    }
  });

  it('encodes gradients with low error (DXT1 / DXT5)', () => {
    const img = testPattern(64, 64);
    for (const fmt of ['DXT1', 'DXT5'] as const) {
      const src = fmt === 'DXT1' ? { ...img, data: img.data.map((v, i) => (i % 4 === 3 ? 255 : v)) as Uint8ClampedArray } : img;
      const dec = decodeBlocks(fmt, encodeBlocks(fmt, src.data, 64, 64), 64, 64);
      const err = rasterError(src, { width: 64, height: 64, data: dec });
      expect(err.rgb).toBeLessThan(9);
      if (fmt === 'DXT5') expect(err.alpha).toBeLessThan(3);
    }
  });

  it('DXT1 punch-through alpha keeps transparent texels transparent', () => {
    const r = createRaster(8, 8, [255, 0, 0, 255]);
    for (let i = 0; i < 8; i++) r.data[(i * 8 + i) * 4 + 3] = 0;
    const dec = decodeBlocks('DXT1', encodeBlocks('DXT1', r.data, 8, 8), 8, 8);
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) expect(dec[(y * 8 + x) * 4 + 3]).toBe(x === y ? 0 : 255);
  });

  it('DXT5 preserves alpha extremes (camo mask 0/255)', () => {
    const r = createRaster(8, 8, [90, 90, 90, 255]);
    for (let i = 0; i < 32; i++) r.data[i * 4 + 3] = 0;
    const dec = decodeBlocks('DXT5', encodeBlocks('DXT5', r.data, 8, 8), 8, 8);
    for (let i = 0; i < 64; i++) expect(dec[i * 4 + 3]).toBe(i < 32 ? 0 : 255);
  });
});

describe('IWI v8', () => {
  it('writes the retail header layout (smallest mip first, picmip sizes)', () => {
    const img = testPattern(128, 128, false);
    const bytes = writeIwi(img, { format: IwiFormat.DXT1, flags: RETAIL_COLOR_FLAGS });
    const h = readIwiHeader(bytes);
    expect(h.version).toBe(8);
    expect(h.format).toBe(IwiFormat.DXT1);
    expect(h.flags).toBe(0x340);
    // identical to retail weapon_camo_*.iwi sizes
    expect(bytes.length).toBe(10968);
    expect(h.fileSizeForPicmip).toEqual([10968, 2776, 728, 216]);
    const back = readIwi(bytes, { allMips: true });
    expect(back.mips.length).toBe(8);
    expect(back.mips[0].width).toBe(128);
    expect(back.mips[7].width).toBe(1);
  });

  it('round-trips DXT5 with alpha and RGBA losslessly', () => {
    const img = testPattern(64, 32);
    const dxt5 = readIwi(writeIwi(img, { format: IwiFormat.DXT5 })).mips[0];
    expect(rasterError(img, dxt5).rgb).toBeLessThan(9);
    expect(rasterError(img, dxt5).alpha).toBeLessThan(3);
    const rgba = readIwi(writeIwi(img, { format: IwiFormat.BITMAP_RGBA })).mips[0];
    expect(rasterError(img, rgba).rgb).toBe(0);
    expect(rasterError(img, rgba).alpha).toBe(0);
  });

  it('supports textures without mipmaps', () => {
    const img = testPattern(40, 20);
    const bytes = writeIwi(img, { format: IwiFormat.BITMAP_RGBA, mipmaps: false });
    const h = readIwiHeader(bytes);
    expect(h.flags & IwiFlags.NOMIPMAPS).toBeTruthy();
    expect(h.fileSizeForPicmip.every((s) => s === bytes.length)).toBe(true);
  });

  it('rejects non-power-of-two mipmapped and garbage input', () => {
    expect(() => writeIwi(testPattern(100, 100), { format: IwiFormat.DXT1 })).toThrow();
    expect(() => readIwi(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(/IWI/);
    const truncated = writeIwi(testPattern(64, 64), { format: IwiFormat.DXT5 }).subarray(0, 100);
    expect(() => readIwi(truncated)).toThrow(/Truncated/);
  });

  it.skipIf(!HAS_GAME)('decodes retail MW2 camo and weapon textures', () => {
    const camo = readFromIwd('iw_07.iwd', 'images/weapon_camo_red_tiger.iwi');
    const img = readIwi(camo, { allMips: true });
    expect(img.header.format).toBe(IwiFormat.DXT1);
    expect(img.mips[0].width).toBe(128);
    expect(img.mips.length).toBe(8);
    // re-encoding the decoded retail texture must give the same size and close pixels
    const re = writeIwi(img.mips[0], { format: IwiFormat.DXT1, flags: img.header.flags });
    expect(re.length).toBe(camo.length);
    expect(rasterError(img.mips[0], readIwi(re).mips[0]).rgb).toBeLessThan(4);

    const col = readIwi(readFromIwd('iw_07.iwd', 'images/weapon_cheytac_new_col.iwi'));
    expect(col.header.format).toBe(IwiFormat.DXT5);
    expect(col.mips[0].width).toBe(1024);
    // the colour map alpha is the camo mask: it must contain both camo and no-camo texels
    let masked = 0, unmasked = 0;
    for (let i = 3; i < col.mips[0].data.length; i += 4) {
      if (col.mips[0].data[i] > 200) masked++;
      else if (col.mips[0].data[i] < 50) unmasked++;
    }
    expect(masked).toBeGreaterThan(1000);
    expect(unmasked).toBeGreaterThan(1000);
  });
});

describe('DDS', () => {
  it('round-trips DXT1/DXT3/DXT5/RGBA8 with mip chains', () => {
    const img = testPattern(32, 32);
    for (const f of ['DXT1', 'DXT3', 'DXT5', 'RGBA8'] as const) {
      const dds = writeDds(img, f);
      const back = readDds(dds, { allMips: true });
      expect(back.info.width).toBe(32);
      expect(back.mips.length).toBe(6);
      const src = f === 'DXT1' ? testPattern(32, 32, false) : img;
      const e = rasterError(src, f === 'DXT1' ? readDds(writeDds(src, f)).mips[0] : back.mips[0]);
      expect(e.rgb).toBeLessThan(f === 'RGBA8' ? 0.001 : 10);
    }
  });
  it('rejects bad data', () => {
    expect(() => readDds(new Uint8Array(200))).toThrow(/DDS/);
  });
});

describe('TGA / PNG / sniffing', () => {
  it('round-trips TGA and PNG', () => {
    const img = testPattern(33, 17);
    expect(rasterError(img, readTga(writeTga(img))).rgb).toBe(0);
    expect(rasterError(img, decodePng(encodePng(img))).rgb).toBe(0);
    expect(rasterError(img, decodePng(encodePng(img))).alpha).toBe(0);
  });

  it('detects formats by content, not extension', () => {
    const png = encodePng(testPattern(4, 4));
    expect(sniff(png, 'texture.dds').kind).toBe('png');
    expect(sniff(png, 'texture.dds').extensionMismatch).toBeTruthy();
    expect(sniff(writeDds(testPattern(4, 4), 'DXT1'), 'x.png').kind).toBe('dds');
    expect(sniff(writeIwi(testPattern(4, 4), { format: IwiFormat.DXT1 }), 'x').kind).toBe('iwi');
    expect(sniff(writeTga(testPattern(4, 4)), 'a.tga').kind).toBe('tga');
    expect(sniff(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'a.svg').kind).toBe('svg');
    expect(sniff(new Uint8Array([1, 2, 3]), 'x.bin').kind).toBe('unknown');
  });

  it('builds box-filtered mip chains down to 1x1', () => {
    const chain = buildMipChain(createRaster(16, 4, [10, 20, 30, 255]));
    expect(chain.map((m) => `${m.width}x${m.height}`)).toEqual(['16x4', '8x2', '4x1', '2x1', '1x1']);
    expect(Array.from(chain[4].data)).toEqual([10, 20, 30, 255]);
  });
});
