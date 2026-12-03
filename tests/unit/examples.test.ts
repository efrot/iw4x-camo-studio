/** The shipped examples (npm run examples) open with the app's own loaders. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPack, loadProject } from '../../src/shared/document/project';
import { importPsd } from '../../src/shared/document/psd';
import { readIwi } from '../../src/shared/formats/iwi';

const DIR = join(__dirname, '..', '..', 'examples');

describe.skipIf(!existsSync(join(DIR, 'example-pack.iw4camopack')))('examples', () => {
  it('projects load without warnings', () => {
    const files = readdirSync(join(DIR, 'projects')).filter((f) => f.endsWith('.iw4camo'));
    expect(files.length).toBe(4);
    for (const f of files) {
      const p = loadProject(readFileSync(join(DIR, 'projects', f)));
      expect(p.warnings, f).toEqual([]);
      expect(p.doc.kind).toBe('camo');
      expect(p.doc.target.image).toMatch(/^weapon_camo_/);
      expect(p.doc.stacks.color!.map((l) => l.type)).toEqual(['group', 'raster']);
    }
  });

  it('the pack lists its camos and carries valid IWIs', () => {
    const pack = loadPack(readFileSync(join(DIR, 'example-pack.iw4camopack')));
    expect(pack.warnings).toEqual([]);
    expect(pack.items).toHaveLength(4);
    expect(pack.images.map((i) => i.name).sort()).toEqual(['weapon_camo_arctic.iwi', 'weapon_camo_orange_fall.iwi', 'weapon_camo_red_urban.iwi', 'weapon_camo_woodland.iwi']);
    for (const img of pack.images) {
      const iwi = readIwi(img.bytes, { allMips: true });
      expect(iwi.header.version).toBe(8);
      expect(iwi.header.flags & 0x2).toBe(0);
      expect(iwi.mips[0].width).toBe(512);
      expect(iwi.mips.length).toBeGreaterThan(5);
    }
  });

  it('the layered PSD keeps its structure', () => {
    const r = importPsd(readFileSync(join(DIR, 'layered-camo.psd')), { fileName: 'layered-camo.psd', kind: 'camo' });
    const color = r.doc.stacks.color!;
    expect(color.map((l) => l.type)).toEqual(['group', 'group', 'adjustment', 'raster']);
    const details = color[1];
    expect(details.type === 'group' && details.children.map((c) => [c.blend, c.clip])).toEqual([['multiply', false], ['screen', true]]);
    expect(details.type === 'group' && details.children[0].mask).toBeTruthy();
  });
});
