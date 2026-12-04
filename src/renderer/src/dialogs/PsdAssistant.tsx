/**
 * PSD import assistant: after a PSD opens (layers, masks and effects kept as the import report lists
 * them), it asks what the file is for, guesses from the file name, layer names, size and channel
 * groups, and sets the camo slot or weapon texture the export will replace.
 */
import { useMemo, useState } from 'react';
import type { PsdReport } from '@shared/document/psd';
import type { WeaponEntry } from '@shared/types';
import { walkLayers } from '@shared/document/model';
import { useApp, useDocs } from '../state/app';
import type { DocSession } from '../engine/session';
import { Button, Select, cx } from '../ui/kit';
import { Icon } from '../ui/icons';

export interface PsdGuess {
  kind: 'camo' | 'skin';
  kindReason: string;
  weapon: WeaponEntry | null;
  weaponReason: string | null;
  /** exact game image named in the file or layer names */
  image: string | null;
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ');

/** Colour maps a weapon skin can replace (no runtime-only "$" images). */
export function colorMaps(w: WeaponEntry): string[] {
  return [...new Set(w.materials.flatMap((m) => m.textures.filter((q) => q.semantic === 'colorMap' && !q.image.startsWith('$')).map((q) => q.image)))];
}

/** Guesses what the PSD is for, from names, size and channel groups. Pure apart from reading the index. */
export function guessPsdTarget(s: DocSession, weapons: WeaponEntry[]): PsdGuess {
  const names: string[] = [s.doc.name];
  walkLayers(s.doc.stacks.color ?? [], (l) => { names.push(l.name); });
  const text = ` ${norm(names.join(' '))} `;
  const raw = names.join(' ').toLowerCase();
  const hasMask = (s.doc.stacks.mask ?? []).length > 0;

  // an exact game image name in the file or a layer name wins
  let image: string | null = null;
  let weapon: WeaponEntry | null = null;
  for (const w of weapons) {
    const hit = colorMaps(w).find((img) => raw.includes(img.toLowerCase()));
    if (hit) { image = hit; weapon = w; break; }
    const slot = w.camoSlots.find((c) => raw.includes(c.detailImage.toLowerCase()));
    if (slot) { image = slot.detailImage; break; }
  }
  let weaponReason: string | null = weapon ? `the name contains ${image}` : null;
  if (!weapon) {
    // longest display name first so "M4A1" wins over "M4"
    const byName = [...weapons].sort((a, b) => b.displayName.length - a.displayName.length);
    const w = byName.find((x) => text.includes(` ${norm(x.displayName).trim()} `)) ?? byName.find((x) => x.id.length > 2 && text.includes(` ${x.id} `));
    if (w) { weapon = w; weaponReason = `the file or a layer is named after the ${w.displayName}`; }
  }

  let kind: 'camo' | 'skin';
  let kindReason: string;
  if (image && image.startsWith('weapon_camo_')) { kind = 'camo'; kindReason = `it names the camo image ${image}`; }
  else if (image) { kind = 'skin'; kindReason = `it names the weapon texture ${image}`; }
  else if (hasMask) { kind = 'skin'; kindReason = 'it has an @mask group (where camo shows on a weapon texture)'; }
  else if (s.doc.width === s.doc.height && s.doc.width <= 2048) { kind = 'camo'; kindReason = `it is square (${s.doc.width}×${s.doc.height}), like the game's camo tiles`; }
  else { kind = 'skin'; kindReason = `it is not square (${s.doc.width}×${s.doc.height}), like weapon textures`; }
  return { kind, kindReason, weapon, weaponReason, image };
}

export function PsdAssistant({ sessionId, report }: { sessionId: string; report: PsdReport }) {
  const app = useApp();
  const s = useDocs((d) => d.sessions.find((x) => x.id === sessionId) ?? null);
  const weapons = useMemo(() => [...(app.index?.weapons ?? [])].sort((a, b) => a.displayName.localeCompare(b.displayName)), [app.index]);
  const guess = useMemo(() => (s ? guessPsdTarget(s, weapons) : null), [s, weapons]);
  const [kind, setKind] = useState<'camo' | 'skin'>(guess?.kind ?? 'camo');
  const [weaponId, setWeaponId] = useState(guess?.weapon?.id ?? '');
  const weapon = weapons.find((w) => w.id === weaponId) ?? null;
  const [slot, setSlot] = useState(guess?.image && guess.image.startsWith('weapon_camo_') ? guess.image.replace(/^weapon_camo_/, '') : '');
  const [image, setImage] = useState(guess?.image && !guess.image.startsWith('weapon_camo_') ? guess.image : '');
  const [applied, setApplied] = useState<string | null>(null);
  if (!s || !guess) return null;

  const maps = weapon ? colorMaps(weapon) : [];
  const slotId = weapon?.camoSlots.some((c) => c.id === slot) ? slot : weapon?.camoSlots[0]?.id ?? '';
  const skinImage = maps.includes(image) ? image : weapon?.primaryColorMap && maps.includes(weapon.primaryColorMap) ? weapon.primaryColorMap : maps[0] ?? '';
  const canApply = kind === 'camo' || !!weapon;

  const apply = () => {
    const slotInfo = weapon?.camoSlots.find((c) => c.id === slotId);
    const m = weapon?.materials.find((x) => x.textures.some((q) => q.semantic === 'colorMap' && q.image === skinImage));
    s.commit('Set up imported PSD', (d) => {
      d.kind = kind;
      d.target = kind === 'camo'
        ? { ...d.target, weaponId: weapon?.id ?? null, weaponName: weapon?.displayName ?? null, camoSlot: slotInfo?.id ?? null, image: slotInfo?.detailImage ?? d.target.image ?? null, specularImage: null }
        : { ...d.target, weaponId: weapon!.id, weaponName: weapon!.displayName, camoSlot: null, image: skinImage || null, specularImage: m?.textures.find((q) => q.semantic === 'specularMap')?.image ?? null };
    }, { invalidate: { x: 0, y: 0, w: 1, h: 1 } });
    const what = kind === 'camo' ? `Camo${slotInfo ? ` replacing ${slotInfo.name}` : ''}${weapon ? `, previewed on the ${weapon.displayName}` : ''}` : `Weapon skin for the ${weapon!.displayName} (${skinImage})`;
    setApplied(what);
    app.toast('ok', 'PSD set up', `${what}. All layers stay editable.`);
  };

  return (
    <div className="space-y-2 rounded-lg border border-accent/40 bg-accent/5 p-3" data-testid="psd-assistant">
      <div className="flex items-center gap-2 text-[13px] font-semibold"><Icon name="wizard" size={15} className="text-accent" />What is this PSD for?</div>
      <div className="text-[11px] text-mute">
        {report.layerCount} layers in {report.groupCount} groups were kept as editable layers. Looks like a <b>{guess.kind === 'camo' ? 'camo tile' : 'weapon texture'}</b>, because {guess.kindReason}.
        {guess.weapon && guess.weaponReason && <> Weapon: <b>{guess.weapon.displayName}</b>, because {guess.weaponReason}.</>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(['camo', 'skin'] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} data-testid={`psd-kind-${k}`} aria-pressed={kind === k}
            className={cx('rounded-md border p-2 text-left text-[12px] focus-ring', kind === k ? 'border-accent bg-accent/10' : 'border-line bg-panel2 hover:border-line2')}>
            <div className="font-semibold">{k === 'camo' ? 'Camo tile' : 'Weapon skin'}</div>
            <div className="text-[11px] text-mute">{k === 'camo' ? 'A repeating pattern that replaces one of the game camos.' : "A weapon's own texture, laid out like the game's UV map."}</div>
          </button>
        ))}
      </div>
      {weapons.length > 0 ? (
        <div className="space-y-1.5 text-[12px]">
          <Select label="Weapon" value={weaponId} onChange={setWeaponId}
            options={[{ value: '', label: kind === 'camo' ? '— any (stand-in rifle) —' : '— choose a weapon —' }, ...weapons.map((w) => ({ value: w.id, label: w.displayName }))]} />
          {kind === 'camo' && weapon && weapon.camoSlots.length > 0 && (
            <Select label="Replaces camo" value={slotId} onChange={setSlot} options={weapon.camoSlots.map((c) => ({ value: c.id, label: `${c.name} (${c.detailImage})` }))} />
          )}
          {kind === 'camo' && weapon && !weapon.camoSlots.length && <div className="text-[11px] text-warn">This weapon has no camo slots; use “Weapon skin”.</div>}
          {kind === 'skin' && weapon && (
            maps.length ? <Select label="Texture" value={skinImage} onChange={setImage} options={maps.map((i) => ({ value: i, label: i }))} />
              : <div className="text-[11px] text-warn">No replaceable colour texture was found for this weapon.</div>
          )}
        </div>
      ) : (
        <div className="text-[11px] text-warn">The game is not connected, so no weapon can be chosen. A camo is shown on a stand-in rifle; connect the game in Settings to aim it at a weapon.</div>
      )}
      <div className="flex items-center gap-2">
        <Button variant="primary" small disabled={!canApply || (kind === 'skin' && !skinImage)} onClick={apply} data-testid="psd-apply">Use these settings</Button>
        {applied ? <span className="text-[11px] text-ok" data-testid="psd-applied">{applied}</span> : <span className="text-[11px] text-dim">“Put in game” then checks the size and format against the game's original.</span>}
      </div>
    </div>
  );
}
