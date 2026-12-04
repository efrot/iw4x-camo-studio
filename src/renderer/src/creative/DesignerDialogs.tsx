/**
 * Smart designer (rule-based suggestions from colours, style and mood; no AI and no network) and the
 * design mixer (two designs layered with a mix mode and a patchy mask).
 */
import { useMemo, useState } from 'react';
import { DEFAULT_PREFS, designVariations, mixDesigns, type DesignerPrefs, type Mood, type StyleFamily, type SurfaceLook } from '@shared/design/designer';
import { DESIGN_MAP, type DesignPreset } from '@shared/design/presets';
import type { BlendMode } from '@shared/document/model';
import type { DesignSpec } from '@shared/design/spec';
import { findDesign } from '../engine/design';
import { useApp, useDocs } from '../state/app';
import { Button, ColorInput, Modal, Select, Slider, Toggle } from '../ui/kit';
import { DesignThumb, Note } from './common';
import { DesignGallery, pickDesign } from './DesignPanel';

const FAMILIES: { value: StyleFamily | 'any'; label: string }[] = [
  { value: 'any', label: 'Surprise me' }, { value: 'military', label: 'Military' }, { value: 'geometric', label: 'Geometric' }, { value: 'organic', label: 'Natural' },
  { value: 'luxury', label: 'Luxury' }, { value: 'abstract', label: 'Abstract' }, { value: 'street', label: 'Street' }, { value: 'space', label: 'Space' },
];
const MOODS: { value: Mood; label: string }[] = [
  { value: 'bold', label: 'Bold' }, { value: 'calm', label: 'Calm' }, { value: 'dark', label: 'Dark' }, { value: 'bright', label: 'Bright' }, { value: 'playful', label: 'Playful' }, { value: 'elegant', label: 'Elegant' },
];
const SURFACES: { value: SurfaceLook; label: string }[] = [
  { value: 'any', label: 'Any' }, { value: 'matte', label: 'Matte' }, { value: 'metallic', label: 'Metallic' }, { value: 'glossy', label: 'Glossy (skins)' },
];

export function DesignerDialog({ onClose }: { onClose: () => void }) {
  const s = useDocs((d) => d.active());
  const [prefs, setPrefs] = useState<DesignerPrefs>(() => {
    const cur = s ? findDesign(s)?.spec : null;
    return cur ? { ...DEFAULT_PREFS, primary: cur.base.palette[1] ?? DEFAULT_PREFS.primary, secondary: cur.base.palette[0] ?? null } : DEFAULT_PREFS;
  });
  const [useSecond, setUseSecond] = useState(true);
  const [seed, setSeed] = useState(1);
  const set = (p: Partial<DesignerPrefs>) => setPrefs((o) => ({ ...o, ...p }));
  const ideas = useMemo(() => designVariations({ ...prefs, secondary: useSecond ? prefs.secondary : null }, 8, seed), [prefs, useSecond, seed]);
  const apply = (d: DesignSpec) => {
    if (!s) return;
    void pickDesign(s, d, `Smart designer: ${d.name}`);
    onClose();
  };
  return (
    <Modal title="Smart designer" icon="bulb" onClose={onClose} width={860} testId="designer-dialog"
      footer={<><span className="mr-auto text-[11px] text-dim">Suggestions follow fixed design rules (colour harmony, style, detail). Same choices give the same ideas.</span><Button onClick={onClose}>Close</Button></>}>
      <div className="flex gap-4">
        <div className="w-64 shrink-0 space-y-2">
          <ColorInput label="Main colour" value={prefs.primary} onChange={(v) => set({ primary: v })} />
          <Toggle label="Use a second colour" checked={useSecond} onChange={setUseSecond} />
          {useSecond && <ColorInput label="Second colour" value={prefs.secondary ?? '#16181b'} onChange={(v) => set({ secondary: v })} />}
          <Select label="Style" value={prefs.family} onChange={(v) => set({ family: v })} options={FAMILIES} />
          <Select label="Mood" value={prefs.mood} onChange={(v) => set({ mood: v })} options={MOODS} />
          <Slider label="Simple ↔ busy" value={prefs.complexity} min={0} max={1} step={0.05} onChange={(v) => set({ complexity: v })} />
          <Slider label="Big ↔ fine" value={prefs.detail} min={0} max={1} step={0.05} onChange={(v) => set({ detail: v })} />
          <Slider label="Clean ↔ worn" value={prefs.wear} min={0} max={1} step={0.05} onChange={(v) => set({ wear: v })} />
          <Select label="Surface" value={prefs.surface} onChange={(v) => set({ surface: v })} options={SURFACES} />
          <Slider label="Tidy ↔ wild" value={prefs.chaos} min={0} max={1} step={0.05} onChange={(v) => set({ chaos: v })} />
          <Button icon="refresh" className="w-full" onClick={() => setSeed((x) => x + 1)} data-testid="designer-more">More ideas</Button>
        </div>
        <div className="min-w-0 flex-1">
          <div className="grid grid-cols-4 gap-2" data-testid="designer-ideas">
            {ideas.map((d, i) => (
              <button key={`${seed}-${i}`} onClick={() => apply(d)} className="overflow-hidden rounded-md border border-line text-left hover:border-accent focus-ring" data-testid={`idea-${i}`}>
                <DesignThumb spec={d} size={128} className="aspect-square w-full" />
                <div className="truncate px-1.5 py-1 text-[11px]">{d.name}</div>
              </button>
            ))}
          </div>
          {!s && <Note tone="warn">Open a weapon first to use an idea.</Note>}
          <div className="mt-2 text-[11px] text-dim">Pictures show the flat pattern. Click one to put it on the weapon; Ctrl+Z goes back.</div>
        </div>
      </div>
    </Modal>
  );
}

const BLENDS: { value: BlendMode; label: string }[] = [
  { value: 'normal', label: 'On top' }, { value: 'multiply', label: 'Darken' }, { value: 'screen', label: 'Lighten' }, { value: 'overlay', label: 'Contrast' }, { value: 'soft-light', label: 'Soft' }, { value: 'difference', label: 'Inverted' },
];

export function MixerDialog({ onClose }: { onClose: () => void }) {
  const s = useDocs((d) => d.active());
  const cur = s ? findDesign(s)?.spec ?? null : null;
  const [a, setA] = useState<DesignSpec | null>(cur ?? DESIGN_MAP.get('classic-woodland')?.spec ?? null);
  const [b, setB] = useState<DesignSpec | null>(null);
  const [picking, setPicking] = useState<'a' | 'b'>(cur ? 'b' : 'a');
  const [amount, setAmount] = useState(0.7);
  const [blend, setBlend] = useState<BlendMode>('normal');
  const [mask, setMask] = useState(0.5);
  const mixed = useMemo(() => (a && b ? mixDesigns(a, b, { amount, blend, mask }) : null), [a, b, amount, blend, mask]);
  const onPick = (p: DesignPreset) => {
    if (picking === 'a') { setA(p.spec); setPicking('b'); } else setB(p.spec);
  };
  const apply = () => {
    if (!s || !mixed) return;
    void pickDesign(s, mixed, `Mix: ${mixed.name}`);
    onClose();
  };
  const Slot = ({ which, spec, label }: { which: 'a' | 'b'; spec: DesignSpec | null; label: string }) => (
    <button onClick={() => setPicking(which)} className={`flex w-full items-center gap-2 rounded-md border p-1.5 text-left ${picking === which ? 'border-accent bg-accent/10' : 'border-line'}`} data-testid={`mix-slot-${which}`}>
      {spec ? <DesignThumb spec={spec} size={64} className="h-10 w-10 shrink-0 rounded" /> : <span className="h-10 w-10 shrink-0 rounded bg-panel3" />}
      <span className="min-w-0"><span className="block text-[11px] text-mute">{label}</span><span className="block truncate text-[12px]">{spec?.name ?? 'Pick from the list'}</span></span>
    </button>
  );
  return (
    <Modal title="Mix two designs" icon="mix" onClose={onClose} width={900} testId="mixer-dialog"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!mixed || !s} onClick={apply} data-testid="mix-apply">Use this mix</Button></>}>
      <div className="flex h-[520px] gap-4">
        <div className="w-64 shrink-0 space-y-2">
          <Slot which="a" spec={a} label="Bottom design" />
          <Slot which="b" spec={b} label="Top design" />
          <Slider label="Top design strength" value={amount} min={0.1} max={1} step={0.05} onChange={setAmount} />
          <Select label="Mix mode" value={blend} onChange={setBlend} options={BLENDS} />
          <Slider label="Everywhere ↔ patches" value={mask} min={0} max={0.9} step={0.05} onChange={setMask} />
          <div className="overflow-hidden rounded-md border border-line">
            {mixed ? <DesignThumb spec={mixed} size={192} className="aspect-square w-full" /> : <div className="flex aspect-square items-center justify-center text-[11px] text-dim">Pick two designs</div>}
          </div>
          <div className="text-[10px] text-dim">The picture shows both patterns; the mix mode and patches are applied on the weapon.</div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="px-3 text-[12px] font-medium">Choose the {picking === 'a' ? 'bottom' : 'top'} design</div>
          <DesignGallery onPick={onPick} columns={5} />
        </div>
      </div>
    </Modal>
  );
}
