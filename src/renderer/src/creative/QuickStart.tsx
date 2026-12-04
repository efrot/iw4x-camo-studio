/**
 * Quick Start: three plain questions (which weapon, camo or weapon skin, how to start) and the
 * editor opens in Quick Create with the design already on the 3D weapon.
 */
import { useMemo, useState } from 'react';
import type { WeaponEntry } from '@shared/types';
import { DESIGN_PRESETS, type DesignPreset } from '@shared/design/presets';
import { randomizeDesign } from '@shared/design/designer';
import type { DesignSpec } from '@shared/design/spec';
import { useApp } from '../state/app';
import { openDialog as openFileDialog } from '../engine/fileActions';
import { errorMessage } from '../lib/api';
import { Button, Modal, Progress, cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import { GameThumb } from '../screens/HomeScreen';
import { BigChoice } from './common';
import { DesignGallery } from './DesignPanel';
import { primarySkinImage, startCreation } from './actions';

type Step = 'weapon' | 'kind' | 'start';

export function QuickStartDialog({ onClose, arg }: { onClose: () => void; arg: unknown }) {
  const app = useApp();
  const pre = (arg as { weaponId?: string; design?: DesignSpec } | null) ?? null;
  const [weapon, setWeapon] = useState<WeaponEntry | null>(pre?.weaponId ? app.weapon(pre.weaponId) : null);
  const [step, setStep] = useState<Step>(pre?.weaponId ? 'kind' : app.index ? 'weapon' : 'start');
  const [kind, setKind] = useState<'camo' | 'skin'>('camo');
  const [slot, setSlot] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const weapons = useMemo(() => {
    const all = app.index?.weapons ?? [];
    const ql = q.trim().toLowerCase();
    const rank = (w: WeaponEntry) => (app.settings.favorites.includes(w.id) ? 0 : app.settings.recentWeapons.includes(w.id) ? 1 : 2);
    return all.filter((w) => !ql || w.displayName.toLowerCase().includes(ql) || w.id.includes(ql)).sort((a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName));
  }, [app.index, q, app.settings.favorites, app.settings.recentWeapons]);

  const create = async (design: DesignSpec | null, w: WeaponEntry | null = weapon, k: 'camo' | 'skin' = kind) => {
    setBusy(design ? `Putting “${design.name}” on the weapon` : 'Opening');
    try {
      await startCreation(w, k, k === 'camo' ? slot ?? w?.camoSlots[0]?.id ?? null : null, design);
      onClose();
    } catch (e) {
      app.toast('err', 'Could not start', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  // a design picked on the start page skips "How do you want to start?"
  const chosen = pre?.design ?? null;
  const chooseWeapon = (w: WeaponEntry | null) => {
    setWeapon(w);
    setSlot(w?.camoSlots[0]?.id ?? null);
    setKind(w && !w.camoSlots.length ? 'skin' : 'camo');
    if (!w && chosen) void create(chosen, null, 'camo');
    else setStep(w ? 'kind' : 'start');
  };
  const chooseKind = (k: 'camo' | 'skin') => {
    setKind(k);
    if (chosen) void create(chosen, weapon, k);
    else setStep('start');
  };
  const steps: Step[] = app.index ? (chosen ? ['weapon', 'kind'] : ['weapon', 'kind', 'start']) : ['start'];
  const titles: Record<Step, string> = { weapon: 'Which weapon?', kind: 'Camo or weapon skin?', start: 'How do you want to start?' };

  return (
    <Modal title={chosen ? `Put “${chosen.name}” on a weapon` : 'Start something new'} icon="sparkle" onClose={onClose} width={880} testId="quick-start"
      footer={<>
        <div className="mr-auto flex items-center gap-2 text-[11px] text-mute">
          {steps.map((x, i) => <span key={x} className={cx('flex items-center gap-1', x === step && 'text-fg')}><span className={cx('flex h-4 w-4 items-center justify-center rounded-full text-[10px]', x === step ? 'bg-accent text-black' : 'bg-panel3')}>{i + 1}</span>{titles[x]}</span>)}
        </div>
        {step !== steps[0] && <Button variant="ghost" onClick={() => setStep(steps[Math.max(0, steps.indexOf(step) - 1)])}>Back</Button>}
        <Button onClick={onClose}>Cancel</Button>
      </>}>
      <div className="h-[520px]">
        {busy && <div className="mb-2"><Progress value={-1} label={`${busy}…`} /></div>}
        {step === 'weapon' && (
          <div className="flex h-full flex-col gap-2">
            <div className="flex items-center gap-2">
              <input autoFocus className="flex-1" placeholder="Search weapons: intervention, m4, ump…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="qs-search" />
              <Button variant="ghost" onClick={() => chooseWeapon(null)} title="A camo shown on a stand-in rifle, for when you don't need a specific weapon">No specific weapon</Button>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-6 content-start gap-2 overflow-y-auto pr-1">
              {weapons.map((w) => (
                <button key={w.id} onClick={() => chooseWeapon(w)} data-testid={`qs-weapon-${w.id}`} className="overflow-hidden rounded-md border border-line bg-panel2 text-left hover:border-accent focus-ring">
                  <GameThumb image={w.thumbnailImage} className="h-16 bg-panel3 p-1" max={128} />
                  <div className="flex items-center gap-1 truncate px-1.5 py-1 text-[11px]">{app.settings.favorites.includes(w.id) && <Icon name="star" size={10} className="text-accent" fill="currentColor" />}{w.displayName}</div>
                </button>
              ))}
            </div>
          </div>
        )}
        {step === 'kind' && weapon && (
          <div className="grid h-full grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[14px] font-semibold"><GameThumb image={weapon.thumbnailImage} className="h-10 w-16" max={96} />{weapon.displayName}</div>
              <BigChoice icon="palette" title="Camo" recommended={weapon.camoSlots.length > 0} disabled={!weapon.camoSlots.length || !!busy} testId="qs-kind-camo" onClick={() => chooseKind('camo')}>
                A pattern that repeats over the weapon. It replaces one of the game's camos (you pick which), so every weapon using that camo gets it. Best for patterns and colours.
              </BigChoice>
              <BigChoice icon="weapon" title="Weapon skin" disabled={!primarySkinImage(weapon) || !!busy} testId="qs-kind-skin" onClick={() => chooseKind('skin')}>
                Changes this weapon's own texture. Logos and text stay where you put them, and single parts (stock, magazine…) can have their own colour.
              </BigChoice>
              {!weapon.camoSlots.length && <div className="text-[11px] text-warn">This weapon has no camo slots in the game files, so only a weapon skin is possible.</div>}
            </div>
            {weapon.camoSlots.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12px] font-semibold">Camo replaces</div>
                {chosen && <div className="text-[11px] text-mute">Pick the camo to replace, then click “Camo” to put “{chosen.name}” on it.</div>}
                <div className="grid grid-cols-3 gap-1.5">
                  {weapon.camoSlots.map((c) => (
                    <button key={c.id} onClick={() => setSlot(c.id)} data-testid={`qs-slot-${c.id}`} className={cx('overflow-hidden rounded border text-left', (slot ?? weapon.camoSlots[0].id) === c.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
                      <GameThumb image={`weapon_camo_menu_${c.id}`} className="h-10 bg-panel3" fallback="palette" max={96} />
                      <div className="truncate px-1 py-0.5 text-[10px]">{c.name}</div>
                    </button>
                  ))}
                </div>
                <div className="text-[11px] text-dim">In the game, choose this camo in Create-a-Class to see your design. You can undo the install at any time.</div>
              </div>
            )}
          </div>
        )}
        {step === 'start' && (
          <div className="flex h-full gap-4">
            <div className="w-60 shrink-0 space-y-2">
              <BigChoice icon="dice" title="Surprise me" testId="qs-surprise" disabled={!!busy} onClick={() => void create(randomizeDesign(null, 'all', 'balanced', {}, Math.floor(Math.random() * 2 ** 31)))}>A random design to start from.</BigChoice>
              <BigChoice icon="image" title={kind === 'camo' ? 'The original camo' : 'The original texture'} testId="qs-original" disabled={!!busy} onClick={() => void create(null)}>Start from the game's look and change it.</BigChoice>
              <BigChoice icon="import" title="My own file" testId="qs-import" disabled={!!busy} onClick={() => { onClose(); void openFileDialog(); }}>Open a PSD, image, IWI, IWD or project.</BigChoice>
              <div className="text-[11px] text-dim">{weapon ? `${weapon.displayName} · ${kind === 'camo' ? `camo slot ${slot ?? weapon.camoSlots[0]?.id ?? ''}` : 'weapon skin'}` : 'Camo on a stand-in rifle'}</div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="px-3 text-[12px] font-semibold">Or pick a design ({DESIGN_PRESETS.length})</div>
              <DesignGallery columns={5} onPick={(p: DesignPreset) => void create(p.spec)} />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
