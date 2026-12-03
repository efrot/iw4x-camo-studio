import { describe, expect, it } from 'vitest';
import { attachmentChoices, canCombine, hiddenJointIndices, hiddenTagsFor, variantFor } from '../../src/shared/game/attachments';

// hideTags as they appear in the game's m4 weapon files (common_mp)
const m4 = {
  weaponFile: 'm4_mp',
  hideTags: ['tag_acog_2', 'tag_eotech', 'tag_heartbeat', 'tag_m203', 'tag_red_dot', 'tag_shotgun', 'tag_silencer', 'tag_sight_off', 'tag_thermal_scope'],
  variantHideTags: {
    m4_acog_mp: ['tag_eotech', 'tag_m203', 'tag_red_dot', 'tag_shotgun', 'tag_silencer', 'tag_sight_on', 'tag_thermal_scope', 'tag_heartbeat'],
    m4_silencer_mp: ['tag_acog_2', 'tag_eotech', 'tag_heartbeat', 'tag_m203', 'tag_red_dot', 'tag_shotgun', 'tag_sight_off', 'tag_thermal_scope'],
    m4_gl_mp: ['tag_acog_2', 'tag_eotech', 'tag_heartbeat', 'tag_foregrip', 'tag_red_dot', 'tag_shotgun', 'tag_silencer', 'tag_sight_off', 'tag_thermal_scope'],
    m4_acog_silencer_mp: ['tag_thermal_scope', 'tag_eotech', 'tag_heartbeat', 'tag_m203', 'tag_red_dot', 'tag_shotgun', 'tag_sight_on'],
  },
};

describe('attachments', () => {
  it('lists single-attachment variants', () => {
    expect(attachmentChoices(m4)).toEqual(['acog', 'gl', 'silencer']);
  });

  it('uses the base hideTags without attachments', () => {
    expect(hiddenTagsFor(m4, [])).toEqual(m4.hideTags);
  });

  it('uses the variant file for a defined combination, in any order', () => {
    expect(variantFor(m4, ['silencer', 'acog'])).toBe('m4_acog_silencer_mp');
    expect(hiddenTagsFor(m4, ['silencer', 'acog'])).toEqual(m4.variantHideTags.m4_acog_silencer_mp);
    expect(canCombine(m4, ['acog'], 'silencer')).toBe(true);
    expect(canCombine(m4, ['acog'], 'gl')).toBe(false);
  });

  it('derives an undefined combination from the single variants', () => {
    const t = hiddenTagsFor(m4, ['acog', 'gl']);
    expect(t).not.toContain('tag_acog_2');
    expect(t).not.toContain('tag_m203');
    expect(t).toContain('tag_sight_on');
    expect(t).toContain('tag_foregrip');
    expect(t).toContain('tag_silencer');
  });

  it('hides tagged joints and their descendants', () => {
    const names = ['tag_origin', 'j_gun', 'TAG_ACOG_2', 'j_acog_lens', 'tag_silencer'];
    const parents = [-1, 0, 1, 2, 1];
    expect([...hiddenJointIndices(names, parents, ['tag_acog_2'])].sort()).toEqual([2, 3]);
    expect(hiddenJointIndices(names, parents, []).size).toBe(0);
    // a cycle in broken data does not hang
    expect(hiddenJointIndices(['a', 'b'], [1, 0], ['x']).size).toBe(0);
  });
});
