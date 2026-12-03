/**
 * Attachment visibility, from the game's own weapon files. An IW4 view model carries the geometry
 * of every attachment; each weapon file lists the bones it hides (hideTags). The base weapon hides
 * them all, "m4_acog_mp" hides all but the ACOG (and hides the iron sight instead), and so on.
 */
import type { WeaponEntry } from '../types';

type AttachmentSource = Pick<WeaponEntry, 'weaponFile' | 'hideTags'> & { variantHideTags?: Record<string, string[]> };

const baseName = (w: AttachmentSource): string => w.weaponFile.replace(/_mp$/i, '');

/** Attachment names of a variant file ("m4_acog_silencer_mp" → ["acog", "silencer"]). */
export function variantAttachments(w: AttachmentSource, variant: string): string[] {
  const base = baseName(w);
  if (!variant.startsWith(`${base}_`) || !/_mp$/i.test(variant)) return [];
  return variant.slice(base.length + 1, -3).split('_').filter(Boolean);
}

const key = (names: string[]): string => [...names].sort().join('+');

/** The variant weapon file for a set of attachments, if the game defines one. */
export function variantFor(w: AttachmentSource, attachments: string[]): string | null {
  const want = key(attachments);
  for (const v of Object.keys(w.variantHideTags ?? {})) if (key(variantAttachments(w, v)) === want) return v;
  return null;
}

/** Attachments that have their own variant file (these are the ones the preview can show). */
export function attachmentChoices(w: AttachmentSource): string[] {
  const out = new Set<string>();
  for (const v of Object.keys(w.variantHideTags ?? {})) {
    const a = variantAttachments(w, v);
    if (a.length === 1) out.add(a[0]);
  }
  return [...out].sort();
}

/** Whether `extra` can be added to `current` (the game defines that combination). */
export function canCombine(w: AttachmentSource, current: string[], extra: string): boolean {
  if (current.includes(extra)) return true;
  return variantFor(w, [...current, extra]) !== null;
}

/**
 * Bones hidden for a set of attachments: the matching variant file's hideTags; for a combination
 * the game does not define, the base list adjusted by each single-attachment variant.
 */
export function hiddenTagsFor(w: AttachmentSource, attachments: string[]): string[] {
  if (!attachments.length) return w.hideTags;
  const vht = w.variantHideTags ?? {};
  const exact = variantFor(w, attachments);
  if (exact) return vht[exact];
  const hidden = new Set(w.hideTags);
  const base = baseName(w);
  for (const a of attachments) {
    const v = vht[`${base}_${a}_mp`];
    if (!v) continue;
    for (const t of w.hideTags) if (!v.includes(t)) hidden.delete(t);
    for (const t of v) if (!w.hideTags.includes(t)) hidden.add(t);
  }
  return [...hidden];
}

/**
 * Joint indices to hide: every joint named in `tags` and all of its descendants (an attachment's
 * sub-parts hang below its tag). Names compare case-insensitively.
 */
export function hiddenJointIndices(jointNames: string[], jointParents: number[], tags: string[]): Set<number> {
  const want = new Set(tags.map((t) => t.toLowerCase()));
  const names = jointNames.map((n) => n.toLowerCase());
  const out = new Set<number>();
  if (!want.size) return out;
  for (let i = 0; i < names.length; i++) {
    for (let j = i, steps = 0; j >= 0 && steps <= names.length; j = jointParents[j] ?? -1, steps++) {
      if (want.has(names[j])) {
        out.add(i);
        break;
      }
    }
  }
  return out;
}

const LABELS: Record<string, string> = {
  acog: 'ACOG Scope', reflex: 'Red Dot Sight', eotech: 'Holographic Sight', thermal: 'Thermal Scope',
  heartbeat: 'Heartbeat Sensor', silencer: 'Silencer', gl: 'Grenade Launcher', shotgun: 'Shotgun',
  fmj: 'FMJ', xmags: 'Extended Mags', akimbo: 'Akimbo', rof: 'Rapid Fire', tactical: 'Tactical Knife',
};

export const attachmentLabel = (a: string): string => LABELS[a] ?? a.charAt(0).toUpperCase() + a.slice(1);
