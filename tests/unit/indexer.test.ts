import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { buildWeaponIndex } from '../../src/main/game/indexer';
import { validateInstall, parseLibraryFolders } from '../../src/main/game/detect';
import { GameFileSystem } from '../../src/main/game/iwdfs';
import { readIwi } from '../../src/shared/formats/iwi';
import { extractModel } from '../../src/shared/formats/glb';
import { readFileSync } from 'node:fs';
import { hiddenJointIndices, hiddenTagsFor } from '../../src/shared/game/attachments';
import { GAME_DIR, HAS_GAME } from './helpers';

const UNLINKER = join(GAME_DIR, 'Unlinker.exe');
const CAN_INDEX = HAS_GAME && existsSync(UNLINKER);
const CACHE = process.env.IW4CS_TEST_CACHE ?? join(tmpdir(), 'iw4cs-test-cache');

describe('install detection', () => {
  it('parses Steam libraryfolders.vdf', () => {
    const vdf = '"libraryfolders"\n{\n "0"\n {\n  "path"  "C:\\\\Program Files (x86)\\\\Steam"\n }\n "1" { "path" "D:\\\\SteamLibrary" }\n}';
    expect(parseLibraryFolders(vdf)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
  });
  it('reports a missing folder', () => {
    const v = validateInstall(join(tmpdir(), 'definitely-not-a-game-dir-xyz'));
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toMatch(/does not exist/);
  });
  it.skipIf(!HAS_GAME)('validates the real installation', () => {
    const v = validateInstall(GAME_DIR);
    expect(v.ok).toBe(true);
    expect(v.iwdCount).toBeGreaterThan(10);
    expect(v.zonesFound).toContain('zone/english/common_mp.ff');
  });
});

describe.skipIf(!CAN_INDEX)('weapon index from real game files', () => {
  it('discovers weapons, camo slots and materials dynamically', async () => {
    mkdirSync(CACHE, { recursive: true });
    const index = await buildWeaponIndex({ gameDir: GAME_DIR, unlinker: UNLINKER, cacheDir: CACHE, includeMods: false });
    const ids = index.weapons.map((w) => w.id);
    for (const w of ['cheytac', 'barrett', 'deserteagle', 'usp', 'beretta', 'beretta393', 'spas12', 'model1887', 'ump45', 'famas', 'ak47', 'scar', 'm4', 'tavor']) {
      expect(ids, w).toContain(w);
    }
    const iv = index.weapons.find((w) => w.id === 'cheytac')!;
    expect(iv.displayName).toBe('Intervention');
    expect(iv.category).toBe('sniper');
    expect(iv.viewModel).toBe('viewmodel_cheytac');
    expect(iv.camoSlots.map((s) => s.id)).toEqual(['woodland', 'desert', 'arctic', 'digital', 'red_urban', 'red_tiger', 'blue_tiger', 'orange_fall']);
    const rt = iv.camoSlots.find((s) => s.id === 'red_tiger')!;
    expect(rt.detailImage).toBe('weapon_camo_red_tiger');
    expect(rt.detailScale[0]).toBeCloseTo(2.4, 3);
    expect(rt.name).toBe('Red Tiger');
    expect(iv.primaryColorMap).toBe('weapon_cheytac_new_col');
    expect(iv.hideTags).toContain('tag_acog_2');
    expect(iv.variants).toContain('cheytac_acog_mp');
    // camo textures are shared by many weapons
    expect(index.imageUsers.weapon_camo_red_tiger.length).toBeGreaterThan(20);
    // IW4X additions are distinguished from MW2 weapons
    const m40 = index.weapons.find((w) => w.id === 'm40a3');
    if (m40) {
      expect(m40.source).toBe('iw4x');
      expect(m40.camoSlots.length).toBe(0);
    }
    expect(index.weapons.find((w) => w.id === 'beretta393')!.category).toBe('machine_pistol');
    expect(index.camoTable.find((c) => c.index === 6)?.id).toBe('red_tiger');

    // the cached model exists and decodes
    const glb = readFileSync(join(CACHE, 'zones', index.modelZones[iv.viewModel], 'model_export', `${iv.viewModel}_lod0.glb`));
    const model = extractModel(new Uint8Array(glb), iv.viewModel);
    expect(model.primitives.length).toBeGreaterThan(10);
    expect(model.jointNames).toContain('j_bolt');
    expect(model.primitives.some((p) => p.materialName === 'mc/mtl_weapon_cheytac' && p.uvs)).toBe(true);

    // attachments: the variant weapon files say which bones each one shows
    expect(iv.variantHideTags.cheytac_acog_mp).not.toContain('tag_acog_2');
    expect(iv.variantHideTags.cheytac_acog_mp).toContain('tag_cheytac_scope');
    const hidden = hiddenJointIndices(model.jointNames, model.jointParents, hiddenTagsFor(iv, []));
    expect(model.jointNames.map((n) => n.toLowerCase())).toContain('tag_acog_2');
    const skinnedToHidden = model.primitives.reduce((n, p) => n + (p.vertexJoint ? p.vertexJoint.filter((j) => hidden.has(j)).length : 0), 0);
    expect(skinnedToHidden, 'the base model hides attachment geometry').toBeGreaterThan(100);
    const acog = hiddenJointIndices(model.jointNames, model.jointParents, hiddenTagsFor(iv, ['acog']));
    expect(acog.size).toBeLessThan(hidden.size + 3);
    expect([...acog].some((j) => model.jointNames[j].toLowerCase() === 'tag_acog_2')).toBe(false);
  }, 600000);

  it('resolves weapon images through the IWD search path', async () => {
    const fs = await GameFileSystem.create(GAME_DIR, { includeUserraw: false });
    const r = await fs.read('images/weapon_cheytac_new_col.iwi');
    expect(r?.source.label).toMatch(/iw_\d+\.iwd/);
    const img = readIwi(r!.bytes);
    expect(img.mips[0].width).toBe(1024);
    // IW4X ships extra camo textures in its own IWD
    const extra = await fs.locate('images/weapon_camo_brockhaurd.iwi');
    expect(extra[0]?.layer).toBe('iw4x');
  });
});
