/** Paint (Creative Studio): brush presets, colours from the design, painting on 3D or the flat texture. */
import type { DocSession } from '../engine/session';
import * as ops from '../engine/layerOps';
import { findDesign } from '../engine/design';
import { useSessionTick } from '../engine/hooks';
import { useTools, useView, useApp, type ToolId, type ToolState } from '../state/app';
import { ColorInput, Slider, Toggle, cx } from '../ui/kit';
import { Icon, type IconName } from '../ui/icons';
import { Note, PanelTitle, Swatch } from './common';

export const BRUSH_PRESETS: { id: string; label: string; hint: string; patch: Partial<ToolState> }[] = [
  { id: 'marker', label: 'Marker', hint: 'Solid, crisp edge', patch: { tool: 'brush', hardness: 0.95, opacity: 1, flow: 1, spacing: 0.1 } },
  { id: 'airbrush', label: 'Airbrush', hint: 'Soft, builds up slowly', patch: { tool: 'brush', hardness: 0.05, opacity: 0.6, flow: 0.25, spacing: 0.08 } },
  { id: 'detail', label: 'Fine detail', hint: 'Small and precise', patch: { tool: 'brush', size: 4, hardness: 0.8, opacity: 1, flow: 1, spacing: 0.1 } },
  { id: 'wide', label: 'Wide', hint: 'Big strokes to block in colour', patch: { tool: 'brush', size: 120, hardness: 0.5, opacity: 1, flow: 1, spacing: 0.15 } },
  { id: 'weathering', label: 'Weathering', hint: 'Light, patchy, for wear and dirt', patch: { tool: 'brush', hardness: 0.2, opacity: 0.35, flow: 0.4, spacing: 0.35 } },
  { id: 'eraser', label: 'Eraser', hint: 'Removes your paint', patch: { tool: 'eraser', hardness: 0.8, opacity: 1, flow: 1 } },
];

const TOOLS: { id: ToolId; label: string; icon: IconName; title: string }[] = [
  { id: 'brush', label: 'Brush', icon: 'brush', title: 'Paint (B)' },
  { id: 'eraser', label: 'Eraser', icon: 'eraser', title: 'Erase (E)' },
  { id: 'fill', label: 'Fill part', icon: 'fill', title: 'Click a part of the 3D weapon to fill it (G)' },
  { id: 'picker', label: 'Pick colour', icon: 'picker', title: 'Take a colour from the weapon (I)' },
];

/** Makes sure painting goes into an unlocked pixel layer ("Paint"). */
export function ensurePaintLayer(s: DocSession): void {
  if (s.channel !== 'color') s.setChannel('color');
  if (s.paintTarget()) return;
  const paint = (s.doc.stacks.color ?? []).find((l) => l.role === 'paint' && l.type === 'raster' && !l.locked);
  if (paint) s.setActiveLayer(paint.id);
  else ops.addRasterLayer(s, 'Paint');
}

export function BrushPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure']);
  const t = useTools();
  const view = useView();
  const workspace = useApp((a) => a.workspace);
  const setAppView = useApp((a) => a.setView);
  const appView = useApp((a) => a.view);
  const d = findDesign(s)?.spec;
  const pal = [...new Set([...(d?.base.palette ?? []), ...(d?.overlay?.palette ?? []), '#111214', '#f2f2f2'])];
  const pick = (patch: Partial<ToolState>) => {
    t.set(patch);
    ensurePaintLayer(s);
  };
  return (
    <div className="flex h-full flex-col" data-testid="brush-panel">
      <PanelTitle title="Paint" hint="Paint straight onto the 3D weapon or on the flat texture." />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div className="grid grid-cols-4 gap-1">
          {TOOLS.map((x) => (
            <button key={x.id} title={x.title} onClick={() => pick({ tool: x.id })} data-testid={`paint-tool-${x.id}`} className={cx('flex flex-col items-center gap-1 rounded-md border py-1.5 text-[10px]', t.tool === x.id ? 'border-accent bg-accent/15' : 'border-line text-mute hover:text-fg')}>
              <Icon name={x.icon} size={15} />{x.label}
            </button>
          ))}
        </div>
        <div>
          <div className="mb-1 text-[11px] font-semibold text-mute">Brushes</div>
          <div className="grid grid-cols-3 gap-1">
            {BRUSH_PRESETS.map((b) => <button key={b.id} title={b.hint} onClick={() => pick(b.patch)} data-testid={`brush-${b.id}`} className="rounded border border-line px-1 py-1.5 text-[11px] text-mute hover:border-line2 hover:text-fg">{b.label}</button>)}
          </div>
        </div>
        <div>
          <div className="mb-1 text-[11px] font-semibold text-mute">Colour</div>
          <div className="mb-1 flex flex-wrap gap-1">{pal.map((c) => <Swatch key={c} size="sm" color={c} active={t.primary === c} onClick={() => t.set({ primary: c })} />)}</div>
          <ColorInput label="Brush colour" value={t.primary} onChange={(v) => t.set({ primary: v })} />
        </div>
        <Slider label="Size" value={t.size} min={1} max={500} unit="px" onChange={(v) => t.set({ size: v })} />
        <Slider label="Softness" value={1 - t.hardness} min={0} max={1} step={0.01} onChange={(v) => t.set({ hardness: 1 - v })} />
        <Slider label="Strength" value={t.opacity} min={0.01} max={1} step={0.01} onChange={(v) => t.set({ opacity: v })} />
        <Toggle label="Only the selected part" checked={t.restrictToComponent} onChange={(v) => t.set({ restrictToComponent: v })} title="When a part is selected (double-click it on the weapon), 3D painting stays inside it" />
        {t.restrictToComponent && !view.selectedComponent && <div className="text-[11px] text-warn">Double-click a part on the 3D weapon to select it.</div>}
        <Toggle label="Mirror (flat texture)" checked={t.symmetryX} onChange={(v) => t.set({ symmetryX: v })} />
        <div className="grid grid-cols-2 gap-1">
          <button onClick={() => setAppView('3d')} className={cx('rounded border py-1 text-[11px]', appView === '3d' ? 'border-accent bg-accent/15' : 'border-line text-mute')}>Paint on 3D</button>
          <button onClick={() => setAppView('split')} className={cx('rounded border py-1 text-[11px]', appView !== '3d' ? 'border-accent bg-accent/15' : 'border-line text-mute')}>3D + flat texture</button>
        </div>
        <Note>Your paint goes into its own “Paint” layer above the design, so picking another design keeps it.{workspace !== 'advanced' ? ' Advanced Studio has masks, selections and more tools.' : ''}</Note>
      </div>
    </div>
  );
}
