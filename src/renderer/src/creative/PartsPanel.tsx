/**
 * Parts: colour single weapon parts (stock, magazine, scope…) on a weapon skin. Each part colour is
 * its own layer that keeps the original shading, so it can be changed or removed later.
 */
import { useMemo, useState } from 'react';
import type { DocSession } from '../engine/session';
import type { Layer, RasterLayer } from '@shared/document/model';
import { baseLayer, walkLayers } from '@shared/document/model';
import { hexToRgb } from '@shared/design/color';
import { detailLayerBuffer, findDesign } from '../engine/design';
import * as ops from '../engine/layerOps';
import { useSessionTick } from '../engine/hooks';
import { useView } from '../state/app';
import { bakeFor, islandMask, useModel } from '../state/model';
import { Button, ColorInput, Slider } from '../ui/kit';
import { Icon } from '../ui/icons';
import { BigChoice, Note, PanelTitle, Swatch, useCreative } from './common';
import { skinFromDesign } from './actions';

const STANDARD = ['#111214', '#2b2d31', '#5b5f66', '#c9ccd1', '#f2f2f2', '#4a5a3a', '#7a6a4a', '#b8860b', '#d8b25a', '#8b1e1e', '#1e3a8b', '#ff7a1a'];

export function partLayer(s: DocSession, part: string): RasterLayer | null {
  let hit: RasterLayer | null = null;
  walkLayers(s.doc.stacks.color ?? [], (l) => {
    if (l.type === 'raster' && (l.preserved?.partColor as { part?: string } | undefined)?.part === part) hit = l;
  });
  return hit;
}

/** Colours one part: overlay of the colour with the original's fine detail, masked to the part. */
function colorPart(s: DocSession, part: string, color: string): void {
  const binding = useModel.getState().binding;
  if (!binding || !s.original.color) return;
  const W = s.doc.width, H = s.doc.height;
  const islands = binding.components.get(part) ?? [];
  const mask = islandMask(bakeFor(binding, W, H), islands);
  const detail = detailLayerBuffer(s.original.color, W, H);
  const [r, g, b] = hexToRgb(color);
  const out = new Uint8ClampedArray(W * H * 4);
  const ov = (base: number, d: number) => (base < 128 ? (2 * base * d) / 255 : 255 - (2 * (255 - base) * (255 - d)) / 255);
  for (let i = 0; i < W * H; i++) {
    if (!mask[i]) continue;
    const d = detail.data[i * 4], p = i * 4;
    out[p] = ov(r, d); out[p + 1] = ov(g, d); out[p + 2] = ov(b, d); out[p + 3] = 255;
  }
  const pid = s.addBuffer({ width: W, height: H, data: out });
  const cur = partLayer(s, part);
  if (cur) {
    s.updateLayer(cur.id, (l) => { if (l.type === 'raster') l.pixels = pid; l.preserved = { ...(l.preserved ?? {}), partColor: { part, color } }; }, `Colour ${part}`);
    return;
  }
  const layer: RasterLayer = { ...baseLayer(`Part: ${part}`, { role: 'generated', preserved: { partColor: { part, color } } }), type: 'raster', pixels: pid, bounds: { x: 0, y: 0, w: W, h: H } };
  s.commit(`Colour ${part}`, (d) => {
    const stack = (d.stacks.color ??= []);
    let at = stack.findIndex((l: Layer) => l.role === 'paint' || l.role === 'decal' || l.type === 'text');
    if (at < 0) at = stack.length;
    stack.splice(at, 0, layer);
  }, { channel: 'color' });
  s.setActiveLayer(layer.id);
}

export function PartsPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure', 'history']);
  const c = useCreative();
  const { binding, bindingDoc, loading } = useModel();
  const view = useView();
  const [custom, setCustom] = useState('#ff7a1a');
  const parts = useMemo(() => (binding && bindingDoc === s.id && !binding.generic ? [...binding.components.keys()].sort() : []), [binding, bindingDoc, s.id]);
  const sel = view.selectedComponent && parts.includes(view.selectedComponent) ? view.selectedComponent : null;
  const design = findDesign(s)?.spec;
  const pal = [...new Set([...(design?.base.palette ?? []), ...(design?.overlay?.palette ?? [])])];

  if (s.doc.kind === 'camo') {
    return (
      <div className="flex h-full flex-col" data-testid="parts-panel">
        <PanelTitle title="Parts" hint="Colour the stock, magazine, scope and other parts separately." />
        <div className="space-y-3 p-3">
          <Note tone="game">A camo is one repeating pattern for the whole weapon, so it cannot colour single parts. A weapon skin can: it is the weapon's own texture.</Note>
          <BigChoice icon="part" title="Make a weapon skin with this design" testId="skin-from-design" disabled={!!c.busy || !s.doc.target.weaponId} onClick={() => void c.run('Creating weapon skin', () => skinFromDesign(s))}>
            Opens a new weapon skin for {s.doc.target.weaponName ?? 'this weapon'} with the same design, ready for part colours.
          </BigChoice>
          {!s.doc.target.weaponId && <div className="text-[11px] text-mute">This camo is not linked to a weapon. Pick a weapon from the home screen first.</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col" data-testid="parts-panel">
      <PanelTitle title="Parts" hint="Click a part (or double-click it on the 3D weapon), then pick its colour." />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {!parts.length && (
          loading ? <Note>Loading the weapon model…</Note>
            : <Note tone="warn">Parts need the game's 3D model of this weapon, which is not loaded. Check the game folder in Settings, or use Paint to colour areas by hand.</Note>
        )}
        {parts.length > 0 && (
          <div className="grid grid-cols-2 gap-1">
            {parts.map((p) => {
              const l = partLayer(s, p);
              const col = (l?.preserved?.partColor as { color?: string } | undefined)?.color;
              return (
                <button key={p} data-testid={`part-${p}`} onClick={() => view.set({ selectedComponent: sel === p ? null : p })} onMouseEnter={() => view.set({ hoverComponent: p })} onMouseLeave={() => view.set({ hoverComponent: null })}
                  className={`flex items-center gap-1.5 truncate rounded border px-2 py-1 text-left text-[11px] ${sel === p ? 'border-accent bg-accent/15' : 'border-line hover:border-line2'}`}>
                  <span className="h-3 w-3 shrink-0 rounded-sm border border-black/40" style={{ background: col ?? 'transparent' }} />
                  <span className="truncate">{p}</span>
                </button>
              );
            })}
          </div>
        )}
        {sel && (
          <div className="space-y-2 rounded-md border border-accent/40 p-2" data-testid="part-editor">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold"><Icon name="part" size={13} />{sel}</div>
            {pal.length > 0 && (
              <div>
                <div className="mb-1 text-[11px] text-mute">Design colours</div>
                <div className="flex flex-wrap gap-1">{pal.map((col) => <Swatch key={col} size="sm" color={col} onClick={() => colorPart(s, sel, col)} />)}</div>
              </div>
            )}
            <div>
              <div className="mb-1 text-[11px] text-mute">Colours</div>
              <div className="flex flex-wrap gap-1">{STANDARD.map((col) => <Swatch key={col} size="sm" color={col} onClick={() => colorPart(s, sel, col)} />)}</div>
            </div>
            <div className="flex items-end gap-1">
              <div className="flex-1"><ColorInput label="Own colour" value={custom} onChange={setCustom} /></div>
              <Button small onClick={() => colorPart(s, sel, custom)} data-testid="apply-part-color">Use</Button>
            </div>
            {(() => {
              const l = partLayer(s, sel);
              if (!l) return <div className="text-[11px] text-dim">This part shows the design. Pick a colour to change it.</div>;
              return (
                <>
                  <Slider label="Strength" value={l.opacity} min={0} max={1} step={0.01} onChange={(v) => ops.previewLayer(s, l.id, (x) => { x.opacity = v; })} onCommit={(v) => ops.commitLayerPreview(s, l.id, (x) => { x.opacity = v; }, `${sel} colour strength`)} />
                  <Button small icon="trash" onClick={() => ops.deleteLayer(s, l.id)}>Back to the design</Button>
                </>
              );
            })()}
          </div>
        )}
        {parts.length > 0 && <Note tone="game">Part colours are painted into the weapon's texture, so they show in the game. Parts that share texture space with others (rare) change together.</Note>}
        {parts.length > 0 && !design && <div className="text-[11px] text-dim">Tip: pick a design first; parts you colour stay on top of it.</div>}
      </div>
    </div>
  );
}
