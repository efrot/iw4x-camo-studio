/**
 * Finish: surface effects (wear, scratches, dirt, metal, carbon, shine). Each effect says honestly
 * how it reaches the game: "In the texture" (baked into the colours, always shows) or "Shine map"
 * (changes the specular map; weapon skins only, camo slots only change colour).
 */
import { useState } from 'react';
import type { DocSession } from '../engine/session';
import { FINISHES, FINISH_MAP, type FinishDef, type FinishSpec } from '@shared/design/spec';
import { detailsLayer, endPreview, findDesign, looseFinish, previewDoc, setFinish, setLooseFinish, setOverlayLook } from '../engine/design';
import * as ops from '../engine/layerOps';
import { walkLayers } from '@shared/document/model';
import { useSessionTick } from '../engine/hooks';
import { Badge, Select, Slider, Toggle, cx } from '../ui/kit';
import { Note, PanelTitle, useCreative } from './common';

const GROUPS: { title: string; ids: FinishSpec['id'][] }[] = [
  { title: 'Wear and age', ids: ['worn', 'scratched', 'distressed', 'cracked', 'weathered'] },
  { title: 'Dirt and damage', ids: ['dirt', 'grunge', 'rust', 'burnt', 'splatter'] },
  { title: 'Material', ids: ['brushed', 'carbon', 'emboss', 'grain'] },
  { title: 'Shine', ids: ['matte', 'glossy'] },
];

function SupportBadge({ def, kind }: { def: FinishDef; kind: 'camo' | 'skin' }) {
  if (def.support === 'baked') return <Badge tone="ok">In the texture</Badge>;
  return kind === 'skin' ? <Badge tone="accent">Shine map</Badge> : <Badge tone="warn">Skins only</Badge>;
}

function FinishRow({ s, def }: { s: DocSession; def: FinishDef }) {
  const c = useCreative();
  const design = findDesign(s);
  const inDesign = design?.spec.finishes.find((f) => f.id === def.id) ?? null;
  const loose = !design ? ((looseFinish(s, def.id)?.preserved?.looseFinish as FinishSpec | undefined) ?? null) : null;
  const cur = inDesign ?? loose;
  const [amount, setAmount] = useState<number | null>(null);
  const shown = amount ?? cur?.amount ?? def.defaultAmount;
  const unavailable = (def.support === 'specular' && s.doc.kind === 'camo') || (!design && def.channel !== 'color');
  const apply = (f: FinishSpec | null) => void c.run(def.label, async () => {
    if (design) await setFinish(s, f, def.id);
    else setLooseFinish(s, f, def.id);
    c.set({ lastAction: 'finish' });
  });
  const toggle = (on: boolean) => apply(on ? { id: def.id, amount: shown, seed: Math.floor(Math.random() * 1e6) } : null);
  /** live preview while dragging: scale the finish layer's opacity, re-render on release */
  const preview = (v: number) => {
    setAmount(v);
    if (!cur || def.channel !== 'color') return;
    const k = Math.min(1, v / Math.max(0.05, cur.amount));
    previewDoc(s, (d) => walkLayers(d.stacks.color ?? [], (l) => {
      const f = (l.preserved?.finish ?? l.preserved?.looseFinish) as FinishSpec | undefined;
      if (f?.id === def.id) l.opacity = k;
    }));
  };
  const commit = (v: number) => {
    setAmount(null);
    endPreview(s);
    if (cur) apply({ ...cur, amount: v });
  };
  return (
    <div className={cx('rounded-md border p-2', cur ? 'border-accent/50 bg-accent/5' : 'border-line')} data-testid={`finish-${def.id}`}>
      <div className="flex items-center gap-2">
        <Toggle label={def.label} checked={!!cur} disabled={unavailable || !!c.busy} onChange={toggle} />
        <div className="flex-1" />
        <SupportBadge def={def} kind={s.doc.kind} />
      </div>
      <div className="mt-0.5 text-[10px] text-dim">{def.description}</div>
      {cur && <Slider label="Amount" value={shown} min={0.05} max={1} step={0.01} onChange={preview} onCommit={commit} />}
      {cur && (
        <button className="text-[10px] text-mute underline hover:text-fg" onClick={() => apply({ ...cur, seed: Math.floor(Math.random() * 1e6) })}>New variation</button>
      )}
    </div>
  );
}

export function FinishPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure', 'history']);
  const design = findDesign(s);
  const details = detailsLayer(s);
  const ov = design?.spec.overlay;
  return (
    <div className="flex h-full flex-col" data-testid="finish-panel">
      <PanelTitle title="Finish" hint="Make it look used, metallic or shiny." />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <Note tone="game">
          “In the texture” effects are painted into the colours, so they always show in the game. {s.doc.kind === 'skin' ? '“Shine map” effects change how shiny the weapon is (its specular map).' : 'Camo slots only change colour, so shine effects need a weapon skin.'}
        </Note>
        {!design && <Note>No design on this weapon yet: finishes are added as separate layers on top of your texture.</Note>}
        {details && (
          <Slider label="Weapon details" value={details.opacity} min={0} max={1} step={0.01} title="How strongly the original shading, panel lines and wear show through the design"
            onChange={(v) => ops.previewLayer(s, details.id, (l) => { l.opacity = v; })} onCommit={(v) => ops.commitLayerPreview(s, details.id, (l) => { l.opacity = v; }, 'Weapon details strength')} />
        )}
        {ov && (
          <div className="space-y-1 rounded-md border border-line p-2">
            <div className="text-[11px] font-semibold">Second pattern</div>
            <Slider label="Strength" value={ov.amount} min={0} max={1} step={0.01} onChange={(v) => setOverlayLook(s, { amount: v }, false)} onCommit={(v) => setOverlayLook(s, { amount: v }, true)} />
            <Select label="Mix mode" value={ov.blend} onChange={(v) => setOverlayLook(s, { blend: v }, true)} options={[
              { value: 'normal', label: 'On top' }, { value: 'multiply', label: 'Darken' }, { value: 'screen', label: 'Lighten' }, { value: 'overlay', label: 'Contrast' }, { value: 'soft-light', label: 'Soft' },
            ] as { value: typeof ov.blend; label: string }[]} />
          </div>
        )}
        {GROUPS.map((g) => (
          <div key={g.title} className="space-y-1.5">
            <div className="text-[11px] font-semibold text-mute">{g.title}</div>
            {g.ids.map((id) => {
              const def = FINISH_MAP.get(id);
              return def ? <FinishRow key={id} s={s} def={def} /> : null;
            })}
          </div>
        ))}
        <div className="text-[10px] text-dim">{FINISHES.length} effects. Glow, reflections and animated effects cannot be made with a texture alone, so they are not offered.</div>
      </div>
    </div>
  );
}
